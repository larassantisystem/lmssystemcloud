import React, { useState, useEffect } from 'react';
import {
  Package,
  PackagePlus,
  Clock,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Layers,
  FlaskConical,
  Boxes,
  Truck,
  MinusCircle,
  Scale,
  ShieldAlert,
  RotateCcw,
} from 'lucide-react';
import { RawMaterial, PackagingMaterial } from '../../../types';
import { materialService } from '../../rnd/materials/materialService';
import { packagingService } from '../../rnd/materials/packagingService';
import { warehouseService } from '../warehouseService';
import { stockService } from '../stockService';
import { GrnRecord, GrnStats } from '../types/grnTypes';
import { qualityService } from '../../quality/qualityService';
import { GrnFormModal } from './GrnFormModal';
import { GrnTable } from './GrnTable';
import { QuarantineLabelModal } from './QuarantineLabelModal';
import { StockRawMaterialPage } from './StockRawMaterialPage';
import { StockPackagingPage } from './StockPackagingPage';
import { LocationRelocationPage } from './LocationRelocationPage';
import { useAuth } from '../../../core/auth/AuthContext';
import { MapPin, ArrowRightLeft, Database } from 'lucide-react';
import { CloudflareWarehouseSqlModal } from './CloudflareWarehouseSqlModal';
import { autoArchiveGrnReportPdf } from '../../../core/google/officialReportPdfService';

interface WarehouseModuleProps {
  activeSubTab?: string;
  onSelectSubTab?: (tab: string) => void;
}

export const WarehouseModule: React.FC<WarehouseModuleProps> = ({
  activeSubTab = 'inbound',
  onSelectSubTab,
}) => {
  const { user } = useAuth();
  const [currentTab, setCurrentTab] = useState(activeSubTab || 'inbound');

  // Master Data from RnD - instant cache initializers (0ms)
  const [rawMaterials, setRawMaterials] = useState<RawMaterial[]>(() => materialService.getLocalMaterials());
  const [packagingMaterials, setPackagingMaterials] = useState<PackagingMaterial[]>(() => packagingService.getLocalPackagingMaterials());
  const [rawMasterCount, setRawMasterCount] = useState<number>(() => materialService.getLocalMaterials().length);
  const [packagingMasterCount, setPackagingMasterCount] = useState<number>(() => packagingService.getLocalPackagingMaterials().length);
  const [isLoadingMaster, setIsLoadingMaster] = useState(false);

  // GRN records - instant cache initializers (0ms paint)
  const [grnRecords, setGrnRecords] = useState<GrnRecord[]>(() => warehouseService.getLocalRecords());
  const [isLoadingGrn, setIsLoadingGrn] = useState<boolean>(() => warehouseService.getLocalRecords().length === 0);
  const [serverStats, setServerStats] = useState<GrnStats | null>(null);

  // Modal states
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [quarantineRecordToPrint, setQuarantineRecordToPrint] = useState<GrnRecord | null>(null);
  const [quarantineRecordsToPrint, setQuarantineRecordsToPrint] = useState<GrnRecord[]>([]);
  const [isSqlModalOpen, setIsSqlModalOpen] = useState(false);

  // Sync subTab prop
  useEffect(() => {
    if (activeSubTab) setCurrentTab(activeSubTab);
  }, [activeSubTab]);

  const [grnRefreshKey, setGrnRefreshKey] = useState(0);
  const [requestedGrnCategory, setRequestedGrnCategory] = useState<{
    category: 'raw' | 'packaging' | 'reverted';
    nonce: number;
  } | null>(null);

  const loadData = async (forceStatsRefresh = false) => {
    setIsLoadingGrn(true);
    // 1. Fetch exact SQL GROUP BY aggregate stats (zero row payload)
    warehouseService.getGrnStatsServer(forceStatsRefresh)
      .then((st) => {
        if (st) setServerStats(st);
      })
      .catch((err) => console.warn('[WarehouseModule] getGrnStatsServer fallback:', err))
      .finally(() => {
        setIsLoadingGrn(false);
      });

    // 2. Fetch lightweight cached COUNT(*) only for master catalog badges
    Promise.all([
      materialService.getMaterialsCount().catch(() => rawMaterials.length),
      packagingService.getPackagingMaterialsCount().catch(() => packagingMaterials.length),
    ])
      .then(([rmCount, pmCount]) => {
        if (typeof rmCount === 'number') setRawMasterCount(rmCount);
        if (typeof pmCount === 'number') setPackagingMasterCount(pmCount);
      })
      .finally(() => {
        setIsLoadingMaster(false);
      });
  };

  const handleOpenGrnModal = () => {
    // MaterialSearchDropdown queries server-side (LIMIT 25) on-demand without downloading 2,600+ rows
    setIsModalOpen(true);
  };

  useEffect(() => {
    loadData();
  }, []);

  const stats: GrnStats = serverStats || warehouseService.calculateStats(grnRecords);

  const handleSaveGrn = async (recordData: Omit<GrnRecord, 'id' | 'createdAt'> & { grnNumber?: string }) => {
    const saved = await warehouseService.saveGrnRecord(recordData);
    setGrnRecords((prev) => [saved, ...prev]);
    warehouseService.invalidateCache();
    setGrnRefreshKey((k) => k + 1);
    warehouseService.getGrnStatsServer(true).then((st) => st && setServerStats(st)).catch(() => {});
    // Synchronize stock lots
    await stockService.getStockLots();
    // Auto-upload official GRN PDF report to Google Drive (non-blocking)
    void autoArchiveGrnReportPdf(saved);
    // Buka dialog cetak label karantina otomatis
    setQuarantineRecordToPrint(saved);
  };

  const handleUpdateGrn = async (id: string, updatedData: Partial<GrnRecord>) => {
    let prevRecord = grnRecords.find((r) => r.id === id) || warehouseService.getLocalRecords().find((r) => r.id === id);
    if (!prevRecord) {
      prevRecord = (await warehouseService.getGrnDetail(id)) || undefined;
    }
    const wasReverted = prevRecord?.qcStatus === 'REVERTED_TO_WAREHOUSE';

    const updated = await warehouseService.updateGrnRecord(id, updatedData);
    setGrnRecords((prev) => prev.map((r) => (r.id === id ? updated : r)));
    warehouseService.invalidateCache();
    setGrnRefreshKey((k) => k + 1);
    warehouseService.getGrnStatsServer(true).then((st) => st && setServerStats(st)).catch(() => {});
    await stockService.getStockLots();

    // If this was a correction of a reverted GRN, sync QC report status back to QUARANTINE and notify QC team
    if (wasReverted && updated.qcStatus === 'QUARANTINE') {
      qualityService.invalidateCache();
      void qualityService.getReports(true);
      await qualityService.createNotification({
        title: 'GRN Selesai Diperbaiki Gudang',
        message: `Data penerimaan untuk bahan ${updated.materialName} (${updated.grnNumber}) telah diperbaiki oleh Gudang dan dikembalikan ke status Karantina untuk diproses QC.`,
        type: 'SUCCESS',
        targetDepartments: ['quality', 'warehouse'],
        targetRoles: ['staff', 'supervisor', 'manager'],
        reportId: updated.id,
        grnNumber: updated.grnNumber,
      });
    }
  };

  const handleDeleteGrn = async (id: string) => {
    await warehouseService.deleteGrnRecord(id);
    await qualityService.deleteReportByGrnId(id);
    setGrnRecords((prev) => prev.filter((r) => r.id !== id));
    warehouseService.invalidateCache();
    setGrnRefreshKey((k) => k + 1);
    warehouseService.getGrnStatsServer(true).then((st) => st && setServerStats(st)).catch(() => {});
    await stockService.getStockLots();
  };

  const handleTabChange = (tabId: string) => {
    setCurrentTab(tabId);
    if (onSelectSubTab) onSelectSubTab(tabId);
  };

  return (
    <div className="space-y-6">
      {/* Module Header with Quick Actions */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200/90 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-orange-600 text-white flex items-center justify-center shadow-md shadow-orange-600/20 shrink-0">
              <Package className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black text-slate-900">
                  Warehouse & Logistik CPKB
                </h1>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                  Sistem GRN & Stok Aktif
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Penerimaan barang, pemisahan stok bahan baku & bahan kemas, kartu stok FEFO, dan rekonsiliasi opname.
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                warehouseService.invalidateCache();
                setGrnRefreshKey((k) => k + 1);
                loadData(true);
              }}
              title="Muat ulang data"
              className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              onClick={() => setIsSqlModalOpen(true)}
              className="px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer bg-white shadow-2xs"
              title="Audit Status Database Cloudflare D1 & Skrip SQL"
            >
              <Database className="w-4 h-4 text-emerald-600" />
              <span>Audit DB & SQL</span>
            </button>

            <button
              onClick={handleOpenGrnModal}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md shadow-emerald-600/20 flex items-center gap-2 transition-all cursor-pointer"
            >
              <PackagePlus className="w-4 h-4" />
              <span>Penerimaan Barang Baru (GRN)</span>
            </button>
          </div>
        </div>

        {/* Quick KPI Cards - Real-Time QC Pipeline */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mt-6 pt-6 border-t border-slate-100">
          <div className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-200/70">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
              <span>Total Kedatangan</span>
              <Truck className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="text-xl font-black text-slate-900 mt-1 tabular-nums">
              {stats.totalIncoming} <span className="text-xs font-semibold text-slate-400">Penerimaan</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80">
            <div className="flex items-center justify-between text-[11px] font-bold text-amber-800">
              <span>Karantina (Baru)</span>
              <Clock className="w-3.5 h-3.5 text-amber-600" />
            </div>
            <div className="text-xl font-black text-amber-900 mt-1 tabular-nums">
              {stats.inQuarantine} <span className="text-xs font-semibold text-amber-600">Menunggu QC</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200/80">
            <div className="flex items-center justify-between text-[11px] font-bold text-blue-800">
              <span>Sedang Uji Lab</span>
              <FlaskConical className="w-3.5 h-3.5 text-blue-600" />
            </div>
            <div className="text-xl font-black text-blue-900 mt-1 tabular-nums">
              {stats.underTesting || 0} <span className="text-xs font-semibold text-blue-600">Analisa Staf</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-purple-50/70 border border-purple-200/80">
            <div className="flex items-center justify-between text-[11px] font-bold text-purple-800">
              <span>Menunggu Otorisasi</span>
              <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
            </div>
            <div className="text-xl font-black text-purple-900 mt-1 tabular-nums">
              {stats.awaitingAuth || 0} <span className="text-xs font-semibold text-purple-600">Review QM</span>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/80">
            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-800">
              <span>Lolos QC (Rilis)</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            <div className="text-xl font-black text-emerald-900 mt-1 tabular-nums">
              {stats.passedQC} <span className="text-xs font-semibold text-emerald-600">Siap Pakai</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              handleTabChange('inbound');
              setRequestedGrnCategory({ category: 'reverted', nonce: Date.now() });
            }}
            className="p-3.5 rounded-2xl bg-orange-50/80 hover:bg-orange-100/80 border border-orange-200/90 text-left transition-colors cursor-pointer"
            title="Buka tab khusus Dikembalikan QC"
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-orange-800">
              <span>Dikembalikan QC</span>
              <RotateCcw className="w-3.5 h-3.5 text-orange-600" />
            </div>
            <div className="text-xl font-black text-orange-900 mt-1 tabular-nums">
              {stats.revertedToWarehouse ?? 0}{' '}
              <span className="text-xs font-semibold text-orange-700">Perlu Koreksi</span>
            </div>
          </button>
        </div>
      </div>

      {/* Main Tab Content */}
      {currentTab === 'inbound' && (
        <GrnTable
          records={grnRecords}
          refreshKey={grnRefreshKey}
          requestedCategory={requestedGrnCategory?.category}
          categorySelectSignal={requestedGrnCategory?.nonce}
          onDeleteRecord={handleDeleteGrn}
          onUpdateRecord={handleUpdateGrn}
          onPrintLabel={(rec) => setQuarantineRecordToPrint(rec)}
          onPrintBatchLabels={(recs) => setQuarantineRecordsToPrint(recs)}
        />
      )}

      {currentTab === 'stock-raw' && (
        <StockRawMaterialPage
          onSwitchToPackaging={() => handleTabChange('stock-packaging')}
          packagingCount={packagingMaterials.length || packagingMasterCount}
        />
      )}

      {currentTab === 'stock-packaging' && (
        <StockPackagingPage
          onSwitchToRaw={() => handleTabChange('stock-raw')}
          rawCount={rawMaterials.length || rawMasterCount}
        />
      )}

      {currentTab === 'relocation' && (
        <LocationRelocationPage />
      )}

      {currentTab === 'weighing' && (
        <div className="bg-white p-8 rounded-3xl border border-slate-200 text-center space-y-3">
          <FlaskConical className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">Ruang Timbang FEFO Bersih CPKB</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Hanya material dengan status Lolos QC (Rilis) yang dapat dialokasikan untuk penimbangan batch produksi sesuai First-Expired, First-Out.
          </p>
        </div>
      )}

      {currentTab === 'finished-goods' && (
        <div className="bg-white p-8 rounded-3xl border border-slate-200 text-center space-y-3">
          <Boxes className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-sm font-bold text-slate-800">Gudang Produk Jadi (PJ0001+)</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Penyimpanan produk ruahan yang telah dikemas dalam varian ukuran (PJ-V1, PJ-V2) siap kirim ke distributor.
          </p>
        </div>
      )}

      {/* GRN Form Modal Popup */}
      <GrnFormModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        rawMaterials={rawMaterials}
        packagingMaterials={packagingMaterials}
        onSave={handleSaveGrn}
        userName={user?.name || 'Staf Gudang Logistik'}
      />

      {/* Quarantine Label Print Modal */}
      <QuarantineLabelModal
        isOpen={!!quarantineRecordToPrint || quarantineRecordsToPrint.length > 0}
        onClose={() => {
          setQuarantineRecordToPrint(null);
          setQuarantineRecordsToPrint([]);
        }}
        record={quarantineRecordToPrint}
        records={quarantineRecordsToPrint.length > 0 ? quarantineRecordsToPrint : undefined}
      />

      {/* Cloudflare D1 Warehouse DB Console & SQL Modal */}
      <CloudflareWarehouseSqlModal
        isOpen={isSqlModalOpen}
        onClose={() => setIsSqlModalOpen(false)}
        onDataChanged={loadData}
      />
    </div>
  );
};
