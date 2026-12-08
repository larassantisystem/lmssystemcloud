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
  RcaCapaAiAnalysisResult,
  RcaCapaAiAnalyzeRequest,
  RcaCapaAiRecommendation,
  qualityAiService,
} from '../../services/qualityAiService';
import { CAPA_DEPARTMENT_LABELS } from '../../types/capaTypes';

interface RcaCapaAiAssistantPanelProps {
  actorNik: string;
  disabled?: boolean;
  buildRequestPayload: (userFocusHint: string) => RcaCapaAiAnalyzeRequest;
  onApplyRootCause: (analysis: RcaCapaAiAnalysisResult) => void;
  onSelectCapaRecommendation: (rec: RcaCapaAiRecommendation, analysis: RcaCapaAiAnalysisResult) => void;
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

  const handleRunAnalysis = async () => {
    setAnalyzing(true);
    setErrorMsg(null);
    setRcaApplied(false);
    setUsedCapaIdx({});
    try {
      const payload = buildRequestPayload(focusHint.trim());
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
    if (!analysis) return;
    onSelectCapaRecommendation(rec, analysis);
    setUsedCapaIdx((prev) => ({ ...prev, [idx]: true }));
  };

  return (
    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3 text-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="font-bold text-slate-900 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-slate-700 shrink-0" />
            <span>Asisten Analisa AI — Root Cause (5-Why / 5M) & Rekomendasi CAPA</span>
          </div>
          <p className="text-[11px] text-slate-500">
            Menelaah uraian kasus, temuan lintas departemen, dan kontrol proses CPKB untuk menyusun draf akar penyebab serta usulan CAPA terukur.
          </p>
        </div>

        {!disabled && (
          <button
            type="button"
            onClick={handleRunAnalysis}
            disabled={analyzing}
            className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {analyzing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : analysis ? (
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {analyzing
                ? 'Menganalisa Kasus...'
                : analysis
                ? 'Analisa Ulang AI'
                : 'Analisa dengan AI'}
            </span>
          </button>
        )}
      </div>

      {!disabled && (
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={focusHint}
            disabled={analyzing}
            onChange={(e) => setFocusHint(e.target.value)}
            placeholder="Konteks / fokus tambahan untuk AI (opsional, mis. cek setting mesin filling line 2 atau batch bahan kemas primer)..."
            className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 disabled:bg-slate-100"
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
          <span>Sedang menyusun analisa 5-Why, Fishbone 5M, dan rekomendasi CAPA berbasis data investigasi...</span>
        </div>
      )}

      {analysis && !analyzing && (
        <div className="space-y-3 pt-1">
          {/* Root Cause Draft Card */}
          <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div>
                <div className="font-bold text-slate-900">Hasil Analisa Akar Penyebab (AI Draft)</div>
                <div className="text-[11px] text-slate-500">
                  Faktor Dominan 5M:{' '}
                  <strong className="text-slate-800">
                    {FACTOR_LABELS[analysis.fishbone5M.primaryFactor] || analysis.fishbone5M.primaryFactor}
                  </strong>
                </div>
              </div>

              {!disabled && (
                <button
                  type="button"
                  onClick={handleApplyRca}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                    rcaApplied
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-900 hover:bg-slate-800 text-white'
                  }`}
                >
                  {rcaApplied ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Diterapkan ke Form RCA</span>
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>Terapkan ke Form Root Cause</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-600">Kesimpulan Akar Masalah</div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900 font-medium">
                {analysis.rootCauseSummary}
              </div>
            </div>

            {analysis.analyticalNotes && (
              <div className="text-[11px] text-slate-600 leading-relaxed">
                <strong className="text-slate-800">Pertimbangan Teknis QA:</strong> {analysis.analyticalNotes}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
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

              <div className="space-y-1 text-[11px]">
                <div className="font-semibold text-slate-700">Ringkasan Fishbone 5M</div>
                <div className="space-y-1 text-slate-600">
                  <div><strong className="text-slate-800">Man:</strong> {analysis.fishbone5M.man}</div>
                  <div><strong className="text-slate-800">Machine:</strong> {analysis.fishbone5M.machine}</div>
                  <div><strong className="text-slate-800">Material:</strong> {analysis.fishbone5M.material}</div>
                  <div><strong className="text-slate-800">Method:</strong> {analysis.fishbone5M.method}</div>
                  <div><strong className="text-slate-800">Environment:</strong> {analysis.fishbone5M.environment}</div>
                </div>
              </div>
            </div>

            {analysis.suggestedEffectivenessCriteria && (
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                <strong className="text-slate-900">Usulan Kriteria Verifikasi Efektivitas:</strong>{' '}
                {analysis.suggestedEffectivenessCriteria}
              </div>
            )}
          </div>

          {/* CAPA Recommendations List */}
          {analysis.capaRecommendations.length > 0 && (
            <div className="space-y-2">
              <div className="font-bold text-slate-900">
                Rekomendasi Tindakan CAPA ({analysis.capaRecommendations.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {analysis.capaRecommendations.map((rec, idx) => {
                  const deptLabel =
                    CAPA_DEPARTMENT_LABELS[rec.recommendedDepartment] || rec.recommendedDepartment;
                  const alreadyUsed = Boolean(usedCapaIdx[idx]);
                  return (
                    <div
                      key={`${rec.title}-${idx}`}
                      className="p-3.5 rounded-xl bg-white border border-slate-200 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                          <span
                            className={`font-semibold ${
                              rec.actionType === 'CORRECTIVE' ? 'text-blue-700' : 'text-indigo-700'
                            }`}
                          >
                            {rec.actionType === 'CORRECTIVE' ? 'Corrective Action' : 'Preventive Action'}
                          </span>
                          <span className="font-mono text-slate-500 tabular-nums">
                            {deptLabel} · Target +{rec.suggestedDueDays} hari
                          </span>
                        </div>
                        <div className="font-bold text-slate-900 text-xs">{rec.title}</div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">{rec.description}</p>
                        {rec.rationale && (
                          <p className="text-[11px] text-slate-500">
                            <strong className="text-slate-700">Tujuan:</strong> {rec.rationale}
                          </p>
                        )}
                      </div>

                      {!disabled && (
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
                                <span>Gunakan untuk Buat CAPA</span>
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
