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

export interface RcaCapaAiAnalyzeRequest {
  moduleType: 'COMPLAINT' | 'DEVIATION';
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
  existingRootCause?: {
    problemStatement?: string;
    why1?: string;
    why2?: string;
    why3?: string;
    why4?: string;
    why5?: string;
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
