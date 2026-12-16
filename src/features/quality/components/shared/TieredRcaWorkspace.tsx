import React from 'react';
import { ArrowDown, CheckCircle2, Plus, Trash2 } from 'lucide-react';
import {
  FishboneFactorCategory,
  FishboneHypothesisItem,
  FishboneHypothesisStatus,
  WhyChainBranch,
} from '../../types/deviationTypes';
import {
  FISHBONE_CATEGORY_LABEL_MAP,
  FISHBONE_CATEGORY_META,
  ensureWhyBranchesForSelected,
  formatWhyStepString,
  generateRcaId,
  getActiveWhyBranches,
  getWhyBranchStepDetails,
} from '../../utils/tieredRcaUtils';

interface TieredRcaWorkspaceProps {
  disabled?: boolean;
  problemStatement: string;
  onChangeProblemStatement: (value: string) => void;
  primaryFactor: FishboneFactorCategory;
  onChangePrimaryFactor: (value: FishboneFactorCategory) => void;
  hypotheses: FishboneHypothesisItem[];
  onChangeHypotheses: (next: FishboneHypothesisItem[], nextBranches: WhyChainBranch[]) => void;
  whyChains: WhyChainBranch[];
  onChangeWhyChains: (next: WhyChainBranch[]) => void;
  summary: string;
  onChangeSummary: (value: string) => void;
  summaryLabel?: string;
  summaryPlaceholder?: string;
  summaryRequired?: boolean;
  fishboneAiSlot?: React.ReactNode;
  whyAiSlot?: React.ReactNode;
  onSaveFishbone?: () => void;
  savingFishbone?: boolean;
}

export const TieredRcaWorkspace: React.FC<TieredRcaWorkspaceProps> = ({
  disabled = false,
  problemStatement,
  onChangeProblemStatement,
  primaryFactor,
  onChangePrimaryFactor,
  hypotheses,
  onChangeHypotheses,
  whyChains,
  onChangeWhyChains,
  summary,
  onChangeSummary,
  summaryLabel = 'Kesimpulan Akhir Akar Penyebab (Root Cause Statement)',
  summaryPlaceholder = 'Kesimpulan utama akar penyebab berdasarkan faktor Fishbone terpilih dan penelusuran Why...',
  summaryRequired = false,
  fishboneAiSlot,
  whyAiSlot,
  onSaveFishbone,
  savingFishbone = false,
}) => {
  const totalHypotheses = hypotheses.length;
  const investigatingCount = hypotheses.filter((h) => h.status === 'INVESTIGATING').length;
  const eliminatedCount = hypotheses.filter((h) => h.status === 'ELIMINATED').length;
  const selectedHypotheses = hypotheses.filter((h) => h.status === 'SELECTED');
  const activeBranches = getActiveWhyBranches(hypotheses, whyChains);

  const handleAddHypothesis = (category: FishboneFactorCategory) => {
    if (disabled) return;
    const newItem: FishboneHypothesisItem = {
      id: generateRcaId(`fb-${category.toLowerCase()}`),
      category,
      factorTitle: '',
      investigationNotes: '',
      status: 'INVESTIGATING',
      updatedAt: new Date().toISOString(),
    };
    const nextHyps = [...hypotheses, newItem];
    onChangeHypotheses(nextHyps, ensureWhyBranchesForSelected(nextHyps, whyChains));
  };

  const handleUpdateHypothesis = (
    id: string,
    patch: Partial<FishboneHypothesisItem>
  ) => {
    if (disabled) return;
    const nextHyps = hypotheses.map((h) =>
      h.id === id ? { ...h, ...patch, updatedAt: new Date().toISOString() } : h
    );
    const nextBranches = ensureWhyBranchesForSelected(nextHyps, whyChains);
    onChangeHypotheses(nextHyps, nextBranches);
  };

  const handleDeleteHypothesis = (id: string) => {
    if (disabled) return;
    const nextHyps = hypotheses.filter((h) => h.id !== id);
    const nextBranches = ensureWhyBranchesForSelected(nextHyps, whyChains);
    onChangeHypotheses(nextHyps, nextBranches);
  };

  const handleChangeWhyStep = (
    hypothesisId: string,
    stepIdx: number,
    field: 'why' | 'because',
    value: string
  ) => {
    if (disabled) return;
    const ensured = ensureWhyBranchesForSelected(hypotheses, whyChains);
    const nextBranches = ensured.map((b) => {
      if (b.hypothesisId !== hypothesisId) return b;
      const nextDetails = [...getWhyBranchStepDetails(b)];
      const existing = nextDetails[stepIdx] || { why: '', because: '' };
      nextDetails[stepIdx] = { ...existing, [field]: value };
      return {
        ...b,
        stepDetails: nextDetails,
        steps: nextDetails.map((d) => formatWhyStepString(d)),
      };
    });
    onChangeWhyChains(nextBranches);
  };

  const handleAddWhyStep = (hypothesisId: string) => {
    if (disabled) return;
    const ensured = ensureWhyBranchesForSelected(hypotheses, whyChains);
    const nextBranches = ensured.map((b) => {
      if (b.hypothesisId !== hypothesisId) return b;
      const nextDetails = [...getWhyBranchStepDetails(b), { why: '', because: '' }];
      return {
        ...b,
        stepDetails: nextDetails,
        steps: nextDetails.map((d) => formatWhyStepString(d)),
      };
    });
    onChangeWhyChains(nextBranches);
  };

  const handleRemoveWhyStep = (hypothesisId: string, stepIdx: number) => {
    if (disabled) return;
    const ensured = ensureWhyBranchesForSelected(hypotheses, whyChains);
    const nextBranches = ensured.map((b) => {
      if (b.hypothesisId !== hypothesisId) return b;
      const currentDetails = getWhyBranchStepDetails(b);
      if (currentDetails.length <= 1) return b;
      const nextDetails = currentDetails.filter((_, idx) => idx !== stepIdx);
      return {
        ...b,
        stepDetails: nextDetails,
        steps: nextDetails.map((d) => formatWhyStepString(d)),
      };
    });
    onChangeWhyChains(nextBranches);
  };

  const handleChangeBranchRootCause = (hypothesisId: string, value: string) => {
    if (disabled) return;
    const ensured = ensureWhyBranchesForSelected(hypotheses, whyChains);
    const nextBranches = ensured.map((b) =>
      b.hypothesisId === hypothesisId ? { ...b, branchRootCause: value } : b
    );
    onChangeWhyChains(nextBranches);
  };

  return (
    <div className="space-y-6 text-xs">
      {/* Stage Progression Overview (Clean unboxed typography, tabular numerals) */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 rounded-lg bg-slate-50 border border-slate-200">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-600">
          <span className="font-semibold text-slate-900">Alur RCA Bertingkat</span>
          <span className="text-slate-300">·</span>
          <span>
            <strong className="text-slate-800">01. Fishbone 5M</strong> ({totalHypotheses} faktor)
          </span>
          <span className="text-slate-300">→</span>
          <span>
            <strong className="text-slate-800">02. Investigasi</strong> (
            <span className="font-mono tabular-nums">
              {selectedHypotheses.length} terpilih · {investigatingCount} proses · {eliminatedCount} gugur
            </span>
            )
          </span>
          <span className="text-slate-300">→</span>
          <span>
            <strong className="text-slate-800">03. Why Dinamis</strong> (
            <span className="font-mono tabular-nums">{activeBranches.length} cabang</span>)
          </span>
        </div>
      </div>

      {/* Problem Statement Anchor */}
      <div className="space-y-1.5">
        <label className="font-semibold text-slate-800 block">
          Pernyataan Masalah (Problem Statement)
        </label>
        <textarea
          rows={3}
          disabled={disabled}
          value={problemStatement}
          onChange={(e) => onChangeProblemStatement(e.target.value)}
          placeholder="Rumusan spesifik penyimpangan atau keluhan yang menjadi fokus investigasi..."
          className="w-full px-3 py-2.5 text-xs leading-relaxed bg-white border border-slate-200 rounded-lg resize-y min-h-[76px] disabled:bg-slate-50"
        />
      </div>

      {/* STAGE 1 & 2: FISHBONE 5M MAPPING & INVESTIGATION SCREENING */}
      <div className="space-y-3.5 pt-2 border-t border-slate-200">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-bold text-slate-900">
                Tahap 1 & 2 · Pemetaan Fishbone 5M & Hasil Investigasi Penyebab
              </h4>
              {onSaveFishbone && !disabled && (
                <button
                  type="button"
                  disabled={savingFishbone}
                  onClick={onSaveFishbone}
                  className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-md text-[11px] font-semibold inline-flex items-center gap-1 shadow-xs cursor-pointer disabled:opacity-50"
                >
                  {savingFishbone && <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"></span>}
                  <span>Simpan Fishbone</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Petakan semua kemungkinan penyebab per kategori 5M, catat hasil investigasinya, lalu tandai status <strong className="text-slate-700">Terpilih</strong> untuk faktor yang mengerucut agar masuk ke tahap pendalaman Why.
            </p>
          </div>

          <div className="w-full sm:w-64 shrink-0 space-y-1">
            <label className="text-[11px] font-medium text-slate-600 block">
              Faktor Dominan Utama
            </label>
            <select
              disabled={disabled}
              value={primaryFactor}
              onChange={(e) =>
                onChangePrimaryFactor(e.target.value as FishboneFactorCategory)
              }
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg disabled:bg-slate-50"
            >
              {FISHBONE_CATEGORY_META.map((cat) => (
                <option key={cat.key} value={cat.key}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {fishboneAiSlot}

        <div className="space-y-3">
          {FISHBONE_CATEGORY_META.map((cat, catIdx) => {
            const catItems = hypotheses.filter((h) => h.category === cat.key);
            const catSelected = catItems.filter((h) => h.status === 'SELECTED').length;
            const isPrimary = primaryFactor === cat.key;

            return (
              <div
                key={cat.key}
                className="rounded-lg border border-slate-200 bg-white overflow-hidden"
              >
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono text-[11px] font-bold text-slate-500 tabular-nums">
                      0{catIdx + 1}
                    </span>
                    <span className="font-bold text-slate-900">{cat.label}</span>
                    {isPrimary && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="text-[11px] font-semibold text-slate-800">
                          Faktor Dominan
                        </span>
                      </>
                    )}
                    <span className="text-slate-300">·</span>
                    <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {catItems.length} faktor
                      {catSelected > 0 ? ` (${catSelected} terpilih)` : ''}
                    </span>
                  </div>

                  {!disabled && (
                    <button
                      type="button"
                      onClick={() => handleAddHypothesis(cat.key)}
                      className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-800 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Tambah Faktor {cat.shortLabel}</span>
                    </button>
                  )}
                </div>

                {catItems.length === 0 ? (
                  <div className="px-3.5 py-3 text-[11px] text-slate-400">
                    Belum ada kemungkinan penyebab pada kategori {cat.shortLabel}.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {catItems.map((item, idx) => {
                      const statuses: Array<{
                        key: FishboneHypothesisStatus;
                        label: string;
                      }> = [
                        { key: 'INVESTIGATING', label: 'Investigasi' },
                        { key: 'ELIMINATED', label: 'Gugur' },
                        { key: 'SELECTED', label: 'Terpilih' },
                      ];

                      return (
                        <div key={item.id} className="p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                              Faktor #{idx + 1} · Kemungkinan Penyebab
                            </span>

                            <div className="flex items-center justify-end gap-2 shrink-0">
                              {/* Interactive Segmented Status Control */}
                              <div
                                className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200"
                                role="group"
                                aria-label="Status investigasi faktor"
                              >
                                {statuses.map((st) => {
                                  const active = item.status === st.key;
                                  let activeClasses =
                                    'bg-white text-slate-900 shadow-xs';
                                  if (active && st.key === 'SELECTED') {
                                    activeClasses = 'bg-emerald-700 text-white';
                                  } else if (active && st.key === 'INVESTIGATING') {
                                    activeClasses = 'bg-amber-600 text-white';
                                  } else if (active && st.key === 'ELIMINATED') {
                                    activeClasses = 'bg-slate-600 text-white';
                                  }
                                  return (
                                    <button
                                      key={st.key}
                                      type="button"
                                      disabled={disabled}
                                      onClick={() =>
                                        handleUpdateHypothesis(item.id, {
                                          status: st.key,
                                        })
                                      }
                                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                                        active
                                          ? activeClasses
                                          : 'text-slate-600 hover:text-slate-900'
                                      }`}
                                    >
                                      {st.label}
                                    </button>
                                  );
                                })}
                              </div>

                              {!disabled && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteHypothesis(item.id)}
                                  title="Hapus faktor ini"
                                  className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          <textarea
                            rows={3}
                            disabled={disabled}
                            value={item.factorTitle}
                            onChange={(e) =>
                              handleUpdateHypothesis(item.id, {
                                factorTitle: e.target.value,
                              })
                            }
                            placeholder={cat.placeholder}
                            className={`w-full px-3 py-2.5 text-xs leading-relaxed bg-white border border-slate-200 rounded-lg resize-y min-h-[76px] disabled:bg-slate-50 ${
                              item.status === 'ELIMINATED'
                                ? 'text-slate-400 line-through'
                                : 'text-slate-900 font-medium'
                            }`}
                          />

                          <div className="space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 block">
                              Hasil Investigasi / Bukti Verifikasi Lapangan & Lab
                            </label>
                            <textarea
                              rows={2}
                              disabled={disabled}
                              value={item.investigationNotes}
                              onChange={(e) =>
                                handleUpdateHypothesis(item.id, {
                                  investigationNotes: e.target.value,
                                })
                              }
                              placeholder="Catat hasil pengecekan catatan batch, wawancara, kalibrasi, atau uji lab untuk membuktikan atau menggugurkan faktor ini..."
                              className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-slate-200 rounded-lg resize-y min-h-[60px] disabled:bg-slate-50"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Transition Indicator */}
      <div className="flex items-center justify-center py-1 text-slate-400">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
          <ArrowDown className="w-3.5 h-3.5" />
          <span>
            Mengerucut ke{' '}
            <strong className="font-mono tabular-nums text-slate-800">
              {activeBranches.length}
            </strong>{' '}
            penyebab terpilih untuk didalami dengan Why dinamis
          </span>
        </div>
      </div>

      {/* STAGE 3: DYNAMIC MULTI-BRANCH WHY CHAINS (UNLIMITED DEPTH) */}
      <div className="space-y-3.5 pt-2 border-t border-slate-200">
        <div className="space-y-0.5">
          <h4 className="text-xs font-bold text-slate-900">
            Tahap 3 · Penelusuran Why Berantai per Penyebab Terpilih (Bebas &gt; 5 Pertanyaan)
          </h4>
          <p className="text-[11px] text-slate-500">
            Setiap faktor yang berstatus <strong className="text-slate-700">Terpilih</strong> pada tahap investigasi di atas otomatis muncul sebagai cabang di bawah ini. Tambahkan pertanyaan <strong className="text-slate-700">Why</strong> secukupnya (boleh kurang atau lebih dari 5) sampai menyentuh akar masalah sistemik.
          </p>
        </div>

        {whyAiSlot}

        {activeBranches.length === 0 ? (
          <div className="p-4 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 text-center space-y-1">
            <div className="font-semibold text-slate-700">
              Belum Ada Kemungkinan Penyebab yang Berstatus Terpilih
            </div>
            <p className="text-[11px] text-slate-500 max-w-xl mx-auto">
              Tambahkan faktor pada Fishbone 5M di Tahap 1, isi hasil investigasinya, lalu klik tombol status <strong className="text-slate-700">Terpilih</strong> untuk membuka cabang analisis Why berantai.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {activeBranches.map((branch, branchIdx) => {
              const linkedHyp = hypotheses.find((h) => h.id === branch.hypothesisId);
              const stepDetails = getWhyBranchStepDetails(branch);
              return (
                <div
                  key={branch.id}
                  className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                >
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-500 tabular-nums">
                          Cabang {branchIdx + 1}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-semibold text-slate-700">
                          {FISHBONE_CATEGORY_LABEL_MAP[branch.category]}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-bold text-slate-900">
                          {branch.causeTitle || '(Judul faktor belum diisi)'}
                        </span>
                      </div>
                      {linkedHyp?.investigationNotes && (
                        <div className="text-[11px] text-slate-500">
                          Bukti investigasi: {linkedHyp.investigationNotes}
                        </div>
                      )}
                    </div>

                    <div className="text-[11px] font-mono text-slate-600 tabular-nums inline-flex items-center gap-1 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>{stepDetails.length} Langkah Why</span>
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    {stepDetails.map((detail, stepIdx) => {
                      const isLast = stepIdx === stepDetails.length - 1;
                      return (
                        <div
                          key={`${branch.id}-step-${stepIdx}`}
                          className="p-3 rounded-lg border border-slate-200 bg-slate-50/40 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-slate-700 font-mono tabular-nums">
                              Why {stepIdx + 1}
                              {isLast && stepDetails.length > 1
                                ? ' · Langkah Terdalam Saat Ini'
                                : ''}
                            </span>
                            {!disabled && stepDetails.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleRemoveWhyStep(branch.hypothesisId, stepIdx)
                                }
                                title={`Hapus Why ${stepIdx + 1}`}
                                className="px-2 py-0.5 rounded text-[11px] text-slate-400 hover:text-red-600 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Hapus</span>
                              </button>
                            )}
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="text-[11px] font-medium text-slate-600 block">
                                Pertanyaan (Why)
                              </label>
                              <textarea
                                rows={2}
                                disabled={disabled}
                                value={detail.why}
                                onChange={(e) =>
                                  handleChangeWhyStep(
                                    branch.hypothesisId,
                                    stepIdx,
                                    'why',
                                    e.target.value
                                  )
                                }
                                placeholder={
                                  stepIdx === 0
                                    ? `Mengapa "${branch.causeTitle || 'faktor ini'}" dapat terjadi?`
                                    : `Mengapa kondisi pada Why ${stepIdx} bisa terjadi?`
                                }
                                className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-slate-200 rounded-lg resize-y min-h-[68px] disabled:bg-slate-50"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="text-[11px] font-medium text-slate-600 block">
                                Jawaban / Penyebab (Because)
                              </label>
                              <textarea
                                rows={2}
                                disabled={disabled}
                                value={detail.because}
                                onChange={(e) =>
                                  handleChangeWhyStep(
                                    branch.hypothesisId,
                                    stepIdx,
                                    'because',
                                    e.target.value
                                  )
                                }
                                placeholder={
                                  stepIdx === 0
                                    ? 'Karena ... (isi penyebab faktual yang ditemukan)'
                                    : `Karena ... (jawaban faktual untuk Why ${stepIdx + 1})`
                                }
                                className="w-full px-3 py-2 text-xs leading-relaxed bg-white border border-slate-200 rounded-lg resize-y min-h-[68px] disabled:bg-slate-50"
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}

                    {!disabled && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => handleAddWhyStep(branch.hypothesisId)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Tambah Langkah Why (Why {stepDetails.length + 1})
                          </span>
                        </button>
                      </div>
                    )}

                    <div className="pt-3 border-t border-slate-100 space-y-1">
                      <label className="text-[11px] font-semibold text-slate-700 block">
                        Akar Masalah Cabang {branchIdx + 1} (Ringkasan Akhir Cabang Ini)
                      </label>
                      <textarea
                        rows={2}
                        disabled={disabled}
                        value={branch.branchRootCause || ''}
                        onChange={(e) =>
                          handleChangeBranchRootCause(
                            branch.hypothesisId,
                            e.target.value
                          )
                        }
                        placeholder="Kesimpulan akar masalah sistemik dari penelusuran cabang ini..."
                        className="w-full px-3 py-2 text-xs leading-relaxed bg-slate-50/50 border border-slate-200 rounded-lg resize-y min-h-[60px] disabled:bg-slate-50"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* FINAL SUMMARY */}
      <div className="space-y-1.5 pt-2 border-t border-slate-200">
        <label className="font-semibold text-slate-800 block">
          {summaryLabel} {summaryRequired ? '*' : ''}
        </label>
        <textarea
          rows={4}
          disabled={disabled}
          value={summary}
          onChange={(e) => onChangeSummary(e.target.value)}
          placeholder={summaryPlaceholder}
          className="w-full px-3 py-2.5 text-xs leading-relaxed bg-white border border-slate-200 rounded-lg resize-y min-h-[96px] disabled:bg-slate-50"
        />
      </div>
    </div>
  );
};
