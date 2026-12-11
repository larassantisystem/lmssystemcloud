import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  RcaAiAnalysisStage,
  RcaCapaAiAnalysisResult,
  RcaCapaAiAnalyzeRequest,
  RcaCapaAiRecommendation,
  RcaCapaScope,
  qualityAiService,
} from '../../services/qualityAiService';
import { CAPA_DEPARTMENT_LABELS } from '../../types/capaTypes';

interface RcaCapaAiAssistantPanelProps {
  actorNik: string;
  mode?: RcaAiAnalysisStage;
  capaScope?: RcaCapaScope;
  selectedCausesCount?: number;
  disabled?: boolean;
  buildRequestPayload: (userFocusHint: string) => RcaCapaAiAnalyzeRequest;
  onApplyRootCause: (analysis: RcaCapaAiAnalysisResult) => void;
  onSelectCapaRecommendation?: (
    rec: RcaCapaAiRecommendation,
    analysis: RcaCapaAiAnalysisResult
  ) => void;
}

const FACTOR_LABELS: Record<string, string> = {
  MAN: 'Man (Personel / Operator)',
  MACHINE: 'Machine (Mesin / Peralatan)',
  MATERIAL: 'Material (Bahan Baku / Kemas)',
  METHOD: 'Method (SOP / Prosedur)',
  ENVIRONMENT: 'Environment (Lingkungan / HVAC)',
};

export const RcaCapaAiAssistantPanel: React.FC<RcaCapaAiAssistantPanelProps> = ({
  actorNik,
  mode = 'FULL',
  capaScope = 'ALL',
  selectedCausesCount = 0,
  disabled = false,
  buildRequestPayload,
  onApplyRootCause,
  onSelectCapaRecommendation,
}) => {
  const [focusHint, setFocusHint] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<RcaCapaAiAnalysisResult | null>(null);
  const [rcaApplied, setRcaApplied] = useState(false);
  const [usedCapaIdx, setUsedCapaIdx] = useState<Record<number, boolean>>({});

  const isFishboneMode = mode === 'FISHBONE';
  const isWhyCapaMode = mode === 'WHY_CAPA';
  const isPreventivePrimary = isWhyCapaMode && capaScope === 'PREVENTIVE_PRIMARY';
  const missingSelectedCauses = isWhyCapaMode && selectedCausesCount === 0;

  const panelTitle = isFishboneMode
    ? 'Asisten AI Tahap 1 — Pemetaan Hipotesis Fishbone 5M'
    : isPreventivePrimary
    ? 'Asisten AI Tahap 3 — Penelusuran Why Dinamis & Preventive Action (PA)'
    : isWhyCapaMode
    ? 'Asisten AI Tahap 3 — Penelusuran Why Dinamis & CAPA'
    : 'Asisten Analisa AI — RCA Bertingkat (Fishbone 5M → Investigasi → Why Dinamis)';

  const panelSubtitle = isFishboneMode
    ? 'Menyusun kandidat kemungkinan penyebab di 5M beserta poin investigasi awal sebelum Anda menyaring faktor yang Terpilih.'
    : isPreventivePrimary
    ? 'Mendalami cabang Why berantai (>5 langkah bila perlu), kesimpulan akar masalah, dan rekomendasi Preventive Action (PA) sistemik berdasarkan faktor Terpilih.'
    : isWhyCapaMode
    ? 'Mendalami cabang Why berantai (>5 langkah bila perlu), kesimpulan akar masalah, dan usulan CAPA berdasarkan faktor Terpilih dan catatan investigasi terbaru.'
    : 'Menyaring kemungkinan penyebab pada Fishbone 5M, menandai kandidat utama, mendalami rantai Why sesuai kedalaman masalah, serta menyusun rekomendasi CAPA.';

  const runButtonLabel = analyzing
    ? isFishboneMode
      ? 'Memetakan Fishbone...'
      : isPreventivePrimary
      ? 'Menganalisa Why & PA...'
      : isWhyCapaMode
      ? 'Menganalisa Why & CAPA...'
      : 'Menganalisa Kasus...'
    : analysis
    ? isFishboneMode
      ? 'Analisa Ulang Fishbone'
      : isPreventivePrimary
      ? 'Analisa Ulang Why & PA'
      : isWhyCapaMode
      ? 'Analisa Ulang Why & CAPA'
      : 'Analisa Ulang AI'
    : isFishboneMode
    ? 'Analisa Fishbone dengan AI'
    : isPreventivePrimary
    ? 'Analisa Why & Preventive Action'
    : isWhyCapaMode
    ? 'Analisa Why & CAPA dengan AI'
    : 'Analisa dengan AI';

  const focusPlaceholder = isFishboneMode
    ? 'Fokus / arahan tambahan pemetaan Fishbone (opsional, mis. cek setting mesin filling line 2 atau lot bahan kemas)...'
    : isPreventivePrimary
    ? 'Fokus / arahan tambahan pendalaman Why & Preventive Action (opsional, mis. revisi SOP IPC, poka-yoke sensor, atau pelatihan operator)...'
    : isWhyCapaMode
    ? 'Fokus / arahan tambahan pendalaman Why & CAPA (opsional, mis. perdalam aspek kalibrasi sensor atau revisi SOP IPC)...'
    : 'Konteks / fokus tambahan untuk AI (opsional, mis. cek setting mesin filling line 2 atau batch bahan kemas primer)...';

  const handleRunAnalysis = async () => {
    if (missingSelectedCauses) {
      setErrorMsg(
        'Pilih minimal 1 faktor penyebab berstatus Terpilih pada Tahap 2 terlebih dahulu sebelum menjalankan analisa Why.'
      );
      return;
    }
    setAnalyzing(true);
    setErrorMsg(null);
    setRcaApplied(false);
    setUsedCapaIdx({});
    try {
      const payload = buildRequestPayload(focusHint.trim());
      payload.analysisStage = payload.analysisStage || mode;
      payload.capaScope = payload.capaScope || capaScope;
      const result = await qualityAiService.analyzeRootCauseAndCapa(payload, actorNik);
      setAnalysis(result);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menjalankan analisa AI Root Cause & CAPA.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleApplyRca = () => {
    if (!analysis) return;
    onApplyRootCause(analysis);
    setRcaApplied(true);
  };

  const handleUseCapa = (rec: RcaCapaAiRecommendation, idx: number) => {
    if (!analysis || !onSelectCapaRecommendation) return;
    onSelectCapaRecommendation(rec, analysis);
    setUsedCapaIdx((prev) => ({ ...prev, [idx]: true }));
  };

  const totalWhySteps = (analysis?.whyChains || []).reduce(
    (acc, chain) => acc + (chain.steps?.length || 0),
    0
  );

  return (
    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="space-y-0.5">
          <div className="font-bold text-slate-900 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-slate-700 shrink-0" />
            <span>{panelTitle}</span>
          </div>
          <p className="text-[11px] text-slate-500">{panelSubtitle}</p>
          {isWhyCapaMode && (
            <div className="text-[11px] pt-0.5">
              {missingSelectedCauses ? (
                <span className="text-amber-700 font-medium">
                  Tombol AI nonaktif: isi penyebab dan tandai minimal 1 faktor sebagai{' '}
                  <strong>Terpilih</strong> pada Fishbone di atas terlebih dahulu.
                </span>
              ) : (
                <span className="text-emerald-700 font-medium">
                  <span className="font-mono tabular-nums font-semibold">{selectedCausesCount}</span>{' '}
                  faktor Terpilih &amp; catatan investigasi terbaru siap dianalisa
                </span>
              )}
            </div>
          )}
        </div>

        {!disabled && (
          <button
            type="button"
            onClick={handleRunAnalysis}
            disabled={analyzing || missingSelectedCauses}
            title={
              missingSelectedCauses
                ? 'Pilih minimal 1 faktor penyebab berstatus Terpilih di Fishbone terlebih dahulu'
                : undefined
            }
            className={`px-3.5 py-2 rounded-lg font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              missingSelectedCauses
                ? 'bg-slate-200 text-slate-400 border border-slate-300 cursor-not-allowed'
                : analyzing
                ? 'bg-slate-800 text-white opacity-70 cursor-wait'
                : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
            }`}
          >
            {analyzing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : analysis ? (
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{runButtonLabel}</span>
          </button>
        )}
      </div>

      {!disabled && (
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={focusHint}
            disabled={analyzing || missingSelectedCauses}
            onChange={(e) => setFocusHint(e.target.value)}
            placeholder={
              missingSelectedCauses
                ? 'Tandai faktor Terpilih terlebih dahulu untuk mengisi arahan analisa Why & CAPA...'
                : focusPlaceholder
            }
            className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
          />
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {analyzing && (
        <div className="p-4 rounded-lg bg-white border border-slate-200 flex items-center gap-2.5 text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-slate-800 shrink-0" />
          <span>
            {isFishboneMode
              ? 'Sedang memetakan hipotesis penyebab pada kategori Fishbone 5M dan poin verifikasinya...'
              : isPreventivePrimary
              ? 'Sedang menganalisa cabang Why berantai dari faktor Terpilih, menyimpulkan akar masalah, dan menyusun rekomendasi Preventive Action (PA)...'
              : isWhyCapaMode
              ? 'Sedang menganalisa cabang Why berantai dari faktor Terpilih, menyimpulkan akar masalah, dan menyusun rekomendasi CAPA...'
              : 'Sedang menyusun hipotesis Fishbone 5M, investigasi penyebab, cabang Why dinamis, dan rekomendasi CAPA...'}
          </span>
        </div>
      )}

      {analysis && !analyzing && (
        <div className="space-y-3 pt-1">
          {/* Root Cause Draft Card */}
          <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div>
                <div className="font-bold text-slate-900">
                  {isFishboneMode
                    ? 'Draf Pemetaan Fishbone 5M (AI)'
                    : isWhyCapaMode
                    ? 'Hasil Analisa Why Dinamis & Kesimpulan Akar Masalah (AI)'
                    : 'Hasil Analisa RCA Bertingkat (AI Draft)'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isFishboneMode ? (
                    <>
                      Faktor Dominan 5M:{' '}
                      <strong className="text-slate-800">
                        {FACTOR_LABELS[analysis.fishbone5M.primaryFactor] ||
                          analysis.fishbone5M.primaryFactor}
                      </strong>
                      {' · '}
                      <span className="font-mono tabular-nums">
                        {analysis.fishboneHypotheses?.length || 0} Kandidat Faktor
                      </span>
                    </>
                  ) : isWhyCapaMode ? (
                    <span className="font-mono tabular-nums">
                      {analysis.whyChains?.length || 0} Cabang Why · {totalWhySteps} Langkah Penelusuran
                    </span>
                  ) : (
                    <>
                      Faktor Dominan 5M:{' '}
                      <strong className="text-slate-800">
                        {FACTOR_LABELS[analysis.fishbone5M.primaryFactor] ||
                          analysis.fishbone5M.primaryFactor}
                      </strong>
                      {' · '}
                      <span className="font-mono tabular-nums">
                        {analysis.fishboneHypotheses?.length || 0} Hipotesis ·{' '}
                        {analysis.whyChains?.length || 1} Cabang Why
                      </span>
                    </>
                  )}
                </div>
              </div>

              {!disabled && (
                <button
                  type="button"
                  onClick={handleApplyRca}
                  disabled={missingSelectedCauses}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    missingSelectedCauses
                      ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                      : rcaApplied
                      ? 'bg-emerald-700 text-white cursor-pointer'
                      : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                  }`}
                >
                  {rcaApplied ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isFishboneMode
                          ? 'Diterapkan ke Fishbone 5M'
                          : isWhyCapaMode
                          ? 'Cabang Why & Kesimpulan Diterapkan'
                          : 'Diterapkan ke RCA Bertingkat'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isFishboneMode
                          ? 'Terapkan ke Fishbone 5M'
                          : isWhyCapaMode
                          ? 'Terapkan Cabang Why & Kesimpulan'
                          : 'Terapkan ke Form RCA Bertingkat'}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>

            {isFishboneMode && analysis.problemStatement && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-slate-600">
                  Rumusan Problem Statement
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900 font-medium">
                  {analysis.problemStatement}
                </div>
              </div>
            )}

            {!isFishboneMode && analysis.rootCauseSummary && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-600">
                  Kesimpulan Akar Masalah
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900 font-medium">
                  {analysis.rootCauseSummary}
                </div>
              </div>
            )}

            {analysis.analyticalNotes && (
              <div className="text-[11px] text-slate-600 leading-relaxed">
                <strong className="text-slate-800">Pertimbangan Teknis QA:</strong>{' '}
                {analysis.analyticalNotes}
              </div>
            )}

            {/* Fishbone Hypotheses Preview (shown in FISHBONE and FULL modes) */}
            {!isWhyCapaMode && (
              <>
                {Array.isArray(analysis.fishboneHypotheses) &&
                analysis.fishboneHypotheses.length > 0 ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-semibold text-slate-700">
                      {isFishboneMode
                        ? 'Kandidat Penyebab Fishbone 5M & Poin Verifikasi'
                        : 'Tahap 1 & 2 · Pemetaan & Investigasi Fishbone 5M'}
                    </div>
                    <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 bg-slate-50/60">
                      {analysis.fishboneHypotheses.map((hyp, hIdx) => {
                        const statusLabel =
                          hyp.status === 'SELECTED'
                            ? 'Terpilih'
                            : hyp.status === 'ELIMINATED'
                            ? 'Gugur'
                            : 'Investigasi';
                        const statusColor =
                          hyp.status === 'SELECTED'
                            ? 'text-emerald-700 font-semibold'
                            : hyp.status === 'ELIMINATED'
                            ? 'text-slate-400 line-through'
                            : 'text-amber-700 font-medium';
                        return (
                          <div
                            key={`${hyp.category}-${hIdx}`}
                            className="px-3 py-2 text-[11px] space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-800">
                                {hyp.category} · {hyp.factorTitle}
                              </span>
                              <span className={statusColor}>{statusLabel}</span>
                            </div>
                            {hyp.investigationNotes && (
                              <div className="text-slate-600">{hyp.investigationNotes}</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1 text-[11px]">
                    <div className="font-semibold text-slate-700">Ringkasan Fishbone 5M</div>
                    <div className="space-y-1 text-slate-600">
                      <div>
                        <strong className="text-slate-800">Man:</strong> {analysis.fishbone5M.man}
                      </div>
                      <div>
                        <strong className="text-slate-800">Machine:</strong>{' '}
                        {analysis.fishbone5M.machine}
                      </div>
                      <div>
                        <strong className="text-slate-800">Material:</strong>{' '}
                        {analysis.fishbone5M.material}
                      </div>
                      <div>
                        <strong className="text-slate-800">Method:</strong>{' '}
                        {analysis.fishbone5M.method}
                      </div>
                      <div>
                        <strong className="text-slate-800">Environment:</strong>{' '}
                        {analysis.fishbone5M.environment}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Dynamic Multi-Branch Why Chains Preview (shown in WHY_CAPA and FULL modes) */}
            {!isFishboneMode && (
              <>
                {Array.isArray(analysis.whyChains) && analysis.whyChains.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] font-semibold text-slate-700">
                      Tahap 3 · Cabang Why Dinamis ({analysis.whyChains.length} Penyebab Terpilih)
                    </div>
                    <div className="space-y-2">
                      {analysis.whyChains.map((chain, cIdx) => (
                        <div
                          key={`${chain.causeTitle}-${cIdx}`}
                          className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-1.5 text-[11px]"
                        >
                          <div className="font-semibold text-slate-900">
                            Cabang {cIdx + 1} ({chain.category}) · {chain.causeTitle}
                          </div>
                          <ol className="list-decimal list-inside space-y-1 text-slate-600">
                            {chain.steps.map((stepText, sIdx) => (
                              <li
                                key={sIdx}
                                className={
                                  sIdx === chain.steps.length - 1
                                    ? 'font-semibold text-slate-900'
                                    : ''
                                }
                              >
                                {stepText}
                              </li>
                            ))}
                          </ol>
                          {chain.branchRootCause && (
                            <div className="text-slate-700 pt-1 border-t border-slate-200/70">
                              <strong className="text-slate-900">Akar Masalah Cabang:</strong>{' '}
                              {chain.branchRootCause}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1 text-[11px]">
                    <div className="font-semibold text-slate-700">Rantai 5-Why</div>
                    <ol className="list-decimal list-inside space-y-1 text-slate-600">
                      <li>{analysis.fiveWhys.why1}</li>
                      <li>{analysis.fiveWhys.why2}</li>
                      <li>{analysis.fiveWhys.why3}</li>
                      <li>{analysis.fiveWhys.why4}</li>
                      <li className="font-semibold text-slate-900">{analysis.fiveWhys.why5}</li>
                    </ol>
                  </div>
                )}

                {analysis.suggestedEffectivenessCriteria && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                    <strong className="text-slate-900">
                      Usulan Kriteria Verifikasi Efektivitas:
                    </strong>{' '}
                    {analysis.suggestedEffectivenessCriteria}
                  </div>
                )}
              </>
            )}
          </div>

          {/* CAPA Recommendations List (only in WHY_CAPA and FULL modes) */}
          {!isFishboneMode && analysis.capaRecommendations.length > 0 && (
            <div className="space-y-2">
              <div className="font-bold text-slate-900">
                {isPreventivePrimary
                  ? `Rekomendasi Preventive Action & Tindak Lanjut (${analysis.capaRecommendations.length})`
                  : `Rekomendasi Tindakan CAPA (${analysis.capaRecommendations.length})`}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {analysis.capaRecommendations.map((rec, idx) => {
                  const deptLabel =
                    CAPA_DEPARTMENT_LABELS[rec.recommendedDepartment] ||
                    rec.recommendedDepartment;
                  const alreadyUsed = Boolean(usedCapaIdx[idx]);
                  const actionCtaLabel = isPreventivePrimary
                    ? rec.actionType === 'CORRECTIVE'
                      ? 'Buat CA Susulan'
                      : 'Buat Preventive Action'
                    : 'Gunakan untuk Buat CAPA';
                  return (
                    <div
                      key={`${rec.title}-${idx}`}
                      className="p-3.5 rounded-xl bg-white border border-slate-200 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                          <span
                            className={`font-semibold ${
                              rec.actionType === 'CORRECTIVE'
                                ? 'text-blue-700'
                                : 'text-indigo-700'
                            }`}
                          >
                            {rec.actionType === 'CORRECTIVE'
                              ? isPreventivePrimary
                                ? 'Corrective Action (Susulan)'
                                : 'Corrective Action'
                              : 'Preventive Action'}
                          </span>
                          <span className="font-mono text-slate-500 tabular-nums">
                            {deptLabel} · Target +{rec.suggestedDueDays} hari
                          </span>
                        </div>
                        <div className="font-bold text-slate-900 text-xs">{rec.title}</div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {rec.description}
                        </p>
                        {rec.rationale && (
                          <p className="text-[11px] text-slate-500">
                            <strong className="text-slate-700">Tujuan:</strong> {rec.rationale}
                          </p>
                        )}
                      </div>

                      {!disabled && onSelectCapaRecommendation && (
                        <div className="pt-2 border-t border-slate-100 flex justify-end">
                          <button
                            type="button"
                            onClick={() => handleUseCapa(rec, idx)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                              alreadyUsed
                                ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
                            }`}
                          >
                            {alreadyUsed ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Dipilih untuk CAPA</span>
                              </>
                            ) : (
                              <>
                                <span>{actionCtaLabel}</span>
                                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
