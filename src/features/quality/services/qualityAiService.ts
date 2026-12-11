import {
  FishboneFactorCategory,
  FishboneHypothesisStatus,
} from '../types/deviationTypes';
import { Fishbone5MData } from '../types/complaintTypes';

export interface RcaCapaAiDeptFindingInput {
  department: string;
  title?: string;
  status?: string;
  findings?: string;
}

export interface RcaCapaAiExistingCapaInput {
  actionType: string;
  title: string;
  department: string;
  status: string;
}

export type RcaAiAnalysisStage = 'FISHBONE' | 'WHY_CAPA' | 'FULL';
export type RcaCapaScope = 'PREVENTIVE_PRIMARY' | 'ALL';

export interface RcaCapaAiSelectedCauseInput {
  hypothesisId?: string;
  category: FishboneFactorCategory;
  factorTitle: string;
  investigationNotes: string;
}

export interface RcaCapaAiEliminatedCauseInput {
  category: FishboneFactorCategory;
  factorTitle: string;
  investigationNotes?: string;
}

export interface RcaCapaAiHypothesisItem {
  id?: string;
  category: FishboneFactorCategory;
  factorTitle: string;
  investigationNotes: string;
  status: FishboneHypothesisStatus;
}

export interface RcaCapaAiWhyChainItem {
  hypothesisId?: string;
  category: FishboneFactorCategory;
  causeTitle: string;
  steps: string[];
  branchRootCause: string;
}

export interface RcaCapaAiAnalyzeRequest {
  moduleType: 'COMPLAINT' | 'DEVIATION';
  analysisStage?: RcaAiAnalysisStage;
  capaScope?: RcaCapaScope;
  caseNumber: string;
  title: string;
  productOrMaterial: string;
  batchInfo: string;
  category: string;
  severity: string;
  description: string;
  qaAssessmentNotes?: string;
  containmentSummary?: string;
  departmentInvestigations?: RcaCapaAiDeptFindingInput[];
  selectedCauses?: RcaCapaAiSelectedCauseInput[];
  eliminatedCauses?: RcaCapaAiEliminatedCauseInput[];
  existingRootCause?: {
    problemStatement?: string;
    why1?: string;
    why2?: string;
    why3?: string;
    why4?: string;
    why5?: string;
    fishboneHypotheses?: RcaCapaAiHypothesisItem[];
    whyChains?: RcaCapaAiWhyChainItem[];
    summary?: string;
  };
  existingCapas?: RcaCapaAiExistingCapaInput[];
  userFocusHint?: string;
}

export interface RcaCapaAiRecommendation {
  actionType: 'CORRECTIVE' | 'PREVENTIVE';
  title: string;
  description: string;
  recommendedDepartment: string;
  suggestedDueDays: number;
  rationale: string;
}

export interface RcaCapaAiAnalysisResult {
  problemStatement: string;
  fiveWhys: {
    why1: string;
    why2: string;
    why3: string;
    why4: string;
    why5: string;
  };
  fishbone5M: Fishbone5MData;
  fishboneHypotheses: RcaCapaAiHypothesisItem[];
  whyChains: RcaCapaAiWhyChainItem[];
  rootCauseSummary: string;
  analyticalNotes: string;
  suggestedEffectivenessCriteria: string;
  capaRecommendations: RcaCapaAiRecommendation[];
}

export const qualityAiService = {
  async analyzeRootCauseAndCapa(
    payload: RcaCapaAiAnalyzeRequest,
    actorNik: string
  ): Promise<RcaCapaAiAnalysisResult> {
    const cleanNik = String(actorNik || '').trim();
    if (!cleanNik) {
      throw new Error('Identitas pengguna (NIK) tidak ditemukan untuk menjalankan Asisten AI.');
    }

    const res = await fetch('/api/ai/analyze-rca-capa', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-lms-nik': cleanNik,
      },
      body: JSON.stringify(payload),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success || !data?.analysis) {
      throw new Error(
        data?.error || `Gagal menjalankan analisa AI (HTTP ${res.status}).`
      );
    }

    return data.analysis as RcaCapaAiAnalysisResult;
  },
};
