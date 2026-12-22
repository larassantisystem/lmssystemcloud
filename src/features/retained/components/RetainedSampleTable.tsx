import React, { useState, useMemo } from 'react';
import { Search, Pencil, Trash2, MapPin, Package, FlaskConical, ArchiveRestore } from 'lucide-react';
import { RetainedSampleRecord, RetainedSampleCategory } from '../types/retainedTypes';
import { Pagination } from '../../../core/ui-components/Pagination';
import {
  retainedService,
  getDaysRemaining,
  formatExpirationDisplay,
  formatMonthYearLabel,
} from '../retainedService';

export type RetainedStatusFilter = 'all' | 'active' | 'expiring_soon' | 'stability_due' | 'expired' | 'disposed';

export type RetainedTableScopeMode = 'all' | 'finished_goods' | 'raw_material';

interface RetainedSampleTableProps {
  samples: RetainedSampleRecord[];
  scopeMode?: RetainedTableScopeMode;
  statusFilter: RetainedStatusFilter;
  onStatusFilterChange: (filter: RetainedStatusFilter) => void;
  onEdit: (record: RetainedSampleRecord) => void;
  onRequestDelete: (record: RetainedSampleRecord) => void;
  onRequestDispose: (record: RetainedSampleRecord) => void;
  onOpenStability: (record: RetainedSampleRecord) => void;
}

export const RetainedSampleTable: React.FC<RetainedSampleTableProps> = ({
  samples,
  scopeMode = 'all',
  statusFilter,
  onStatusFilterChange,
  onEdit,
  onRequestDelete,
  onRequestDispose,
  onOpenStability,
}) => {
  const [activeCategory, setActiveCategory] = useState<'all' | RetainedSampleCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  React.useEffect(() => {
    setActiveCategory('all');
    setCurrentPage(1);
  }, [scopeMode]);

  const today = new Date().toISOString().slice(0, 10);

  const filteredSamples = useMemo(() => {
    return samples.filter((s) => {
      if (activeCategory !== 'all' && s.category !== activeCategory) return false;

      const deadline = retainedService.getEffectiveDeadline(s);
      const isExpired = s.status !== 'DISPOSED' && (deadline < today || s.expirationDate < today);
      const isExpiringSoon = retainedService.isExpiringSoon(s, 30);
      const isStabilityDue = retainedService.hasStabilityDue(s, 14);

      if (statusFilter === 'active' && (s.status === 'DISPOSED' || isExpired)) return false;
      if (statusFilter === 'expiring_soon' && !isExpiringSoon) return false;
      if (statusFilter === 'stability_due' && !isStabilityDue) return false;
      if (statusFilter === 'expired' && !isExpired) return false;
      if (statusFilter === 'disposed' && s.status !== 'DISPOSED') return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        s.sampleCode.toLowerCase().includes(q) ||
        s.sampleName.toLowerCase().includes(q) ||
        s.batchNumber.toLowerCase().includes(q) ||
        (s.internalLotNumber || '').toLowerCase().includes(q) ||
        (s.packagingName || '').toLowerCase().includes(q) ||
        (s.packagingCode || '').toLowerCase().includes(q) ||
        s.rackLocation.toLowerCase().includes(q) ||
        (s.sampledBy || '').toLowerCase().includes(q)
      );
    });
  }, [samples, activeCategory, statusFilter, searchQuery, today]);

  const indexOfFirstItem = (currentPage - 1) * itemsPerPage;
  const currentItems = filteredSamples.slice(indexOfFirstItem, indexOfFirstItem + itemsPerPage);
  const totalItems = filteredSamples.length;

  const categoryLabel = (cat: RetainedSampleCategory) => {
    if (cat === 'raw_material') return 'Bahan Baku';
    if (cat === 'packaging') return 'Bahan Kemas';
    return 'Produk Jadi';
  };

  return (
    <div className="space-y-4">
      {/* Category Filter Tabs (only shown when scope has multiple categories) */}
      {scopeMode !== 'finished_goods' && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveCategory('all');
                setCurrentPage(1);
              }}
              className={`px-4 py-2 rounded-xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeCategory === 'all'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              {scopeMode === 'raw_material' ? `Semua Material (${samples.length})` : `Semua Sampel (${samples.length})`}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveCategory('raw_material');
                setCurrentPage(1);
              }}
              className={`px-4 py-2 rounded-xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeCategory === 'raw_material'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              Bahan Baku ({samples.filter((s) => s.category === 'raw_material').length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveCategory('packaging');
                setCurrentPage(1);
              }}
              className={`px-4 py-2 rounded-xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeCategory === 'packaging'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              Bahan Kemas ({samples.filter((s) => s.category === 'packaging').length})
            </button>
            {scopeMode === 'all' && (
              <button
                type="button"
                onClick={() => {
                  setActiveCategory('finished_goods');
                  setCurrentPage(1);
                }}
                className={`px-4 py-2 rounded-xl font-bold text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  activeCategory === 'finished_goods'
                    ? 'bg-purple-600 text-white shadow-sm'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
                }`}
              >
                Produk Jadi ({samples.filter((s) => s.category === 'finished_goods').length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search & Status Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200/90">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Cari sampel pertinggal (Kode, Nama, Batch, Lokasi Rak)..."
            className="w-full pl-10 pr-4 py-2 bg-slate-50/70 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => {
              onStatusFilterChange(e.target.value as RetainedStatusFilter);
              setCurrentPage(1);
            }}
            className="text-xs border border-slate-200 rounded-xl px-3 py-2 bg-white text-slate-700 font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
          >
            <option value="all">Semua Status Penyimpanan</option>
            <option value="active">Aktif Disimpan</option>
            <option value="expiring_soon">Mendekati Batas Simpan (≤ 30 Hari)</option>
            <option value="stability_due">Jadwal Pengujian Jatuh Tempo</option>
            <option value="expired">Melewati Masa Retensi (Expired)</option>
            <option value="disposed">Sudah Dimusnahkan</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/80 font-bold text-slate-600 text-[11px]">
                <th className="py-3.5 px-4 w-12 text-center">No.</th>
                <th className="py-3.5 px-4 min-w-[190px]">Kode &amp; Nama Sampel</th>
                <th className="py-3.5 px-4 min-w-[130px]">No. Batch</th>
                <th className="py-3.5 px-4 min-w-[120px]">Jumlah</th>
                <th className="py-3.5 px-4 min-w-[170px]">Lokasi Rak &amp; Suhu</th>
                <th className="py-3.5 px-4 min-w-[140px]">Jadwal Pengujian</th>
                <th className="py-3.5 px-4 min-w-[155px]">Kedaluwarsa &amp; Retensi</th>
                <th className="py-3.5 px-4 text-center min-w-[120px]">Status</th>
                <th className="py-3.5 px-4 text-right min-w-[140px]">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
              {currentItems.length > 0 ? (
                currentItems.map((rec, index) => {
                  const rowNumber = indexOfFirstItem + index + 1;
                  const deadline = retainedService.getEffectiveDeadline(rec);
                  const daysLeft = getDaysRemaining(deadline, today);
                  const isExpired = rec.status !== 'DISPOSED' && (deadline < today || rec.expirationDate < today);
                  const isExpiringSoon = !isExpired && rec.status !== 'DISPOSED' && retainedService.isExpiringSoon(rec, 30);

                  const pendingMilestones = (rec.stabilityMilestones || [])
                    .filter((m) => m.status === 'PENDING')
                    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
                  const nextMilestone = pendingMilestones[0];

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 text-center font-mono tabular-nums font-bold text-slate-400">
                        {rowNumber}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{rec.sampleName}</div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-slate-700">{rec.sampleCode}</span>
                          <span>·</span>
                          <span>{categoryLabel(rec.category)}</span>
                        </div>
                        {rec.packagingName && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Kemasan: <span className="text-slate-700 font-semibold">{rec.packagingName}</span>
                            {rec.packagingCode && <span className="font-mono text-slate-400"> ({rec.packagingCode})</span>}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono font-bold text-slate-800">{rec.batchNumber}</div>
                        {rec.category !== 'finished_goods' && rec.internalLotNumber && rec.internalLotNumber !== '-' && (
                          <div className="text-[10.5px] font-mono text-slate-400 mt-0.5">
                            Lot: {rec.internalLotNumber}
                          </div>
                        )}
                        <div className="text-[10.5px] text-slate-400 mt-0.5">
                          Petugas: {rec.sampledBy}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums font-bold text-slate-900">
                        {rec.quantity} <span className="font-sans font-normal text-slate-500">{rec.unit}</span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800 flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>{rec.rackLocation}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-400 mt-0.5">{rec.storageCondition}</div>
                      </td>
                      <td className="py-3 px-4">
                        {nextMilestone ? (
                          <div>
                            <div className="font-semibold text-slate-800">{nextMilestone.milestoneName}</div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-500">
                              {formatMonthYearLabel(nextMilestone.targetDate)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-emerald-700 font-semibold">Semua Selesai</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono tabular-nums font-semibold text-slate-800">
                          ED: {formatExpirationDisplay(rec)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                          Retensi: {deadline}
                        </div>
                        <div className="text-[10.5px] text-slate-400">
                          {rec.status === 'DISPOSED'
                            ? `Dimusnahkan ${rec.disposalDate || ''}`
                            : isExpired
                            ? 'Lewat batas retensi'
                            : `${daysLeft} hari tersisa`}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-center">
                        {rec.status === 'DISPOSED' ? (
                          <span className="text-[11px] font-bold text-slate-500">Dimusnahkan</span>
                        ) : isExpired ? (
                          <span className="text-[11px] font-bold text-rose-700">Expired</span>
                        ) : isExpiringSoon ? (
                          <span className="text-[11px] font-bold text-amber-700">Segera Habis</span>
                        ) : (
                          <span className="text-[11px] font-bold text-emerald-700">Aktif Simpan</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenStability(rec)}
                            className="p-1.5 rounded-lg text-blue-600 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition-colors cursor-pointer"
                            title="Jadwal & Hasil Pengujian Retained Sample"
                          >
                            <FlaskConical className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEdit(rec)}
                            className="p-1.5 rounded-lg text-amber-600 bg-amber-50 hover:bg-amber-100 border border-amber-200 transition-colors cursor-pointer"
                            title="Edit Data Sampel"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {rec.status !== 'DISPOSED' && (
                            <button
                              type="button"
                              onClick={() => onRequestDispose(rec)}
                              className="p-1.5 rounded-lg text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
                              title="Tandai Dimusnahkan"
                            >
                              <ArchiveRestore className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRequestDelete(rec)}
                            className="p-1.5 rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer"
                            title="Hapus Rekaman"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <Package className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs font-semibold text-slate-600">Tidak ada data sampel pertinggal ditemukan.</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalItems > 0 && (
          <div className="px-4 pb-3 pt-2">
            <Pagination
              currentPage={currentPage}
              totalItems={totalItems}
              itemsPerPage={itemsPerPage}
              onPageChange={setCurrentPage}
              onItemsPerPageChange={(nextSize) => {
                setItemsPerPage(nextSize);
                setCurrentPage(1);
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
