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
import { getWhyBranchStepDetails } from '../../utils/tieredRcaUtils';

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
  const [isOfflineTemplate, setIsOfflineTemplate] = useState(false);
  const [rcaApplied, setRcaApplied] = useState(false);
  const [usedCapaIdx, setUsedCapaIdx] = useState<Record<string, boolean>>({});
  const [recTab, setRecTab] = useState<'CORRECTIVE' | 'PREVENTIVE'>(
    capaScope === 'PREVENTIVE_PRIMARY' ? 'PREVENTIVE' : 'CORRECTIVE'
  );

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
    ? 'Mengevaluasi deskripsi & kajian: penyebab yang sudah jelas langsung ditetapkan sebagai Terpilih (atau Gugur jika terbukti normal), sedangkan yang masih berupa dugaan diberi status Investigasi beserta saran pengecekan.'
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
    setIsOfflineTemplate(false);
    setRcaApplied(false);
    setUsedCapaIdx({});
    try {
      const payload = buildRequestPayload(focusHint.trim());
      payload.analysisStage = payload.analysisStage || mode;
      payload.capaScope = payload.capaScope || capaScope;
      const result = await qualityAiService.analyzeRootCauseAndCapa(payload, actorNik);
      setAnalysis(result);
      const recs = result.capaRecommendations || [];
      const hasCa = recs.some((r) => r.actionType === 'CORRECTIVE');
      const hasPa = recs.some((r) => r.actionType === 'PREVENTIVE');
      if (isPreventivePrimary && hasPa) {
        setRecTab('PREVENTIVE');
      } else if (!hasCa && hasPa) {
        setRecTab('PREVENTIVE');
      } else {
        setRecTab('CORRECTIVE');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menjalankan analisa AI Root Cause & CAPA.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleUseCpkbTemplate = () => {
    if (missingSelectedCauses) return;
    const payload = buildRequestPayload(focusHint.trim());
    payload.analysisStage = payload.analysisStage || mode;
    payload.capaScope = payload.capaScope || capaScope;
    const draft = qualityAiService.buildCpkbTemplateDraft(payload);
    setAnalysis(draft);
    const recs = draft.capaRecommendations || [];
    const hasCa = recs.some((r) => r.actionType === 'CORRECTIVE');
    const hasPa = recs.some((r) => r.actionType === 'PREVENTIVE');
    if (isPreventivePrimary && hasPa) {
      setRecTab('PREVENTIVE');
    } else if (!hasCa && hasPa) {
      setRecTab('PREVENTIVE');
    } else {
      setRecTab('CORRECTIVE');
    }
    setIsOfflineTemplate(true);
    setRcaApplied(false);
    setUsedCapaIdx({});
  };

  const handleApplyRca = () => {
    if (!analysis) return;
    onApplyRootCause(analysis);
    setRcaApplied(true);
  };

  const handleUseCapa = (rec: RcaCapaAiRecommendation, recKey: string) => {
    if (!analysis || !onSelectCapaRecommendation) return;
    onSelectCapaRecommendation(rec, analysis);
    setUsedCapaIdx((prev) => ({ ...prev, [recKey]: true }));
  };

  const totalWhySteps = (analysis?.whyChains || []).reduce((acc, chain) => {
    const details = getWhyBranchStepDetails(chain);
    const nonEmpty = details.filter((d) => d.why.trim() || d.because.trim()).length;
    return acc + (nonEmpty || details.length);
  }, 0);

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
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 space-y-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            <span className="flex-1">{errorMsg}</span>
          </div>
          {!disabled && !missingSelectedCauses && (
            <div className="pl-6 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleUseCpkbTemplate}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-white border border-red-200 text-red-700 hover:bg-red-100/70 transition-colors cursor-pointer"
              >
                Gunakan Draf Template Standar CPKB/BPOM (Offline)
              </button>
            </div>
          )}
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
                  {isOfflineTemplate
                    ? isFishboneMode
                      ? 'Draf Pemetaan Fishbone 5M (Template CPKB Offline)'
                      : isWhyCapaMode
                      ? 'Draf Penelusuran Why & CAPA (Template CPKB Offline)'
                      : 'Draf Analisa RCA Bertingkat (Template CPKB Offline)'
                    : isFishboneMode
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
                        {(analysis.fishboneHypotheses || []).filter((h) => h.status === 'SELECTED').length} Terpilih ·{' '}
                        {(analysis.fishboneHypotheses || []).filter((h) => h.status === 'INVESTIGATING').length} Investigasi ·{' '}
                        {(analysis.fishboneHypotheses || []).filter((h) => h.status === 'ELIMINATED').length} Gugur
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
                    <div className="space-y-2.5">
                      {analysis.whyChains.map((chain, cIdx) => {
                        const stepDetails = getWhyBranchStepDetails(chain).filter(
                          (d) => d.why.trim() || d.because.trim()
                        );
                        return (
                          <div
                            key={`${chain.causeTitle}-${cIdx}`}
                            className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2 text-[11px]"
                          >
                            <div className="font-semibold text-slate-900">
                              Cabang {cIdx + 1} ({chain.category}) · {chain.causeTitle}
                            </div>

                            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden divide-y divide-slate-200">
                              <div className="hidden md:grid md:grid-cols-[68px_1fr_1fr] gap-3 px-3 py-1.5 bg-slate-100/80 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                <span>Langkah</span>
                                <span>Pertanyaan (Why)</span>
                                <span>Jawaban (Because)</span>
                              </div>
                              {stepDetails.map((detail, sIdx) => {
                                const isLast = sIdx === stepDetails.length - 1;
                                return (
                                  <div
                                    key={sIdx}
                                    className="grid grid-cols-1 md:grid-cols-[68px_1fr_1fr] gap-2 md:gap-3 px-3 py-2 text-slate-700"
                                  >
                                    <div className="font-mono font-semibold text-slate-500 tabular-nums">
                                      Why {sIdx + 1}
                                    </div>
                                    <div>
                                      <span className="md:hidden font-semibold text-slate-500">
                                        Why:{' '}
                                      </span>
                                      {detail.why || '-'}
                                    </div>
                                    <div
                                      className={
                                        isLast ? 'font-semibold text-slate-900' : 'text-slate-800'
                                      }
                                    >
                                      <span className="md:hidden font-semibold text-slate-500">
                                        Because:{' '}
                                      </span>
                                      {detail.because || '-'}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {chain.branchRootCause && (
                              <div className="text-slate-700 pt-1">
                                <strong className="text-slate-900">Akar Masalah Cabang:</strong>{' '}
                                {chain.branchRootCause}
                              </div>
                            )}
                          </div>
                        );
                      })}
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

          {/* CAPA Recommendations List (only in WHY_CAPA and FULL modes, separated into CA & PA tabs) */}
          {!isFishboneMode && analysis.capaRecommendations.length > 0 && (() => {
            const caRecs = analysis.capaRecommendations.filter((r) => r.actionType === 'CORRECTIVE');
            const paRecs = analysis.capaRecommendations.filter((r) => r.actionType === 'PREVENTIVE');
            const activeRecs = recTab === 'CORRECTIVE' ? caRecs : paRecs;
            return (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900">
                    {isPreventivePrimary
                      ? `Rekomendasi Preventive & Corrective Action (${analysis.capaRecommendations.length})`
                      : `Rekomendasi Tindakan CAPA (${analysis.capaRecommendations.length})`}
                  </div>
                  <div
                    className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
                    role="tablist"
                    aria-label="Tab Rekomendasi CA dan PA"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={recTab === 'CORRECTIVE'}
                      onClick={() => setRecTab('CORRECTIVE')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                        recTab === 'CORRECTIVE'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Corrective (CA) · {caRecs.length}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={recTab === 'PREVENTIVE'}
                      onClick={() => setRecTab('PREVENTIVE')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                        recTab === 'PREVENTIVE'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Preventive (PA) · {paRecs.length}
                    </button>
                  </div>
                </div>

                {activeRecs.length === 0 ? (
                  <div className="p-4 rounded-xl bg-white border border-dashed border-slate-200 text-center text-[11px] text-slate-500">
                    {recTab === 'CORRECTIVE'
                      ? 'Tidak ada rekomendasi Corrective Action (CA) pada hasil analisa ini.'
                      : 'Tidak ada rekomendasi Preventive Action (PA) pada hasil analisa ini.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {activeRecs.map((rec, idx) => {
                      const recKey = `${recTab}-${idx}-${rec.title}`;
                      const deptLabel =
                        CAPA_DEPARTMENT_LABELS[rec.recommendedDepartment] ||
                        rec.recommendedDepartment;
                      const alreadyUsed = Boolean(usedCapaIdx[recKey]);
                      const actionCtaLabel = isPreventivePrimary
                        ? rec.actionType === 'CORRECTIVE'
                          ? 'Buat Corrective Action'
                          : 'Buat Preventive Action'
                        : rec.actionType === 'CORRECTIVE'
                        ? 'Buat CA dari Rekomendasi'
                        : 'Buat PA dari Rekomendasi';
                      return (
                        <div
                          key={recKey}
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
                                  ? 'Corrective Action (CA)'
                                  : 'Preventive Action (PA)'}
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
                                onClick={() => handleUseCapa(rec, recKey)}
                                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                                  alreadyUsed
                                    ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border border-slate-300 bg-white hover:bg-slate-50 text-slate-800'
                                }`}
                              >
                                {alreadyUsed ? (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Dipilih untuk {rec.actionType === 'CORRECTIVE' ? 'CA' : 'PA'}</span>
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
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
