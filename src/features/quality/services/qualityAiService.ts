import {
  FishboneFactorCategory,
  FishboneHypothesisStatus,
  WhyStepDetail,
} from '../types/deviationTypes';
import { Fishbone5MData } from '../types/complaintTypes';
import { formatWhyStepString } from '../utils/tieredRcaUtils';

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
  stepDetails?: WhyStepDetail[];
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

function buildWhyStepsForCause(
  title: string,
  category: FishboneFactorCategory,
  factorTitle: string
): { stepDetails: WhyStepDetail[]; steps: string[]; branchRootCause: string } {
  const cleanFactor = factorTitle.trim() || `Faktor ${category}`;
  const caseContext = title.trim() || 'penyimpangan mutu';

  let stepDetails: WhyStepDetail[];
  let branchRootCause: string;

  switch (category) {
    case 'MAN':
      stepDetails = [
        {
          why: `Mengapa ${caseContext} dapat terjadi pada faktor personel?`,
          because: `Karena terdapat deviasi pelaksanaan tugas pada faktor: ${cleanFactor}.`,
        },
        {
          why: 'Mengapa personel tidak menjalankan prosedur sesuai titik kontrol kritis?',
          because: 'Karena pemahaman operator terhadap parameter kritis proses (IPC CPKB) belum seragam antar shift.',
        },
        {
          why: 'Mengapa pemahaman operator antar shift belum seragam?',
          because: 'Karena materi pelatihan operasional belum menekankan verifikasi ganda dan konsekuensi mutu pada lini tersebut.',
        },
        {
          why: 'Mengapa materi pelatihan belum menekankan verifikasi parameter kritis tersebut?',
          because: 'Karena program evaluasi kompetensi berkala dan simulasi kerja (OJT) belum diperbarui sesuai risiko proses.',
        },
        {
          why: 'Mengapa program kualifikasi & OJT belum diperbarui?',
          because: 'Karena sistem peninjauan efektivitas pelatihan CPKB belum terintegrasi langsung dengan catatan deviasi lini.',
        },
      ];
      branchRootCause =
        'Kurangnya standarisasi pelatihan dan verifikasi kepatuhan personel pada titik kritis proses (CPKB).';
      break;
    case 'MACHINE':
      stepDetails = [
        {
          why: `Mengapa ${caseContext} dapat terjadi terkait peralatan atau mesin?`,
          because: `Karena performa atau setting peralatan mengalami ketidaksesuaian: ${cleanFactor}.`,
        },
        {
          why: 'Mengapa setting atau akurasi peralatan menyimpang saat batch berjalan?',
          because: 'Karena verifikasi setup awal dan pengecekan antara tidak mendeteksi pergeseran parameter (drift).',
        },
        {
          why: 'Mengapa pergeseran parameter tidak terdeteksi lebih awal?',
          because: 'Karena checklist pra-operasi belum menetapkan batas toleransi peringatan dini (alert limit).',
        },
        {
          why: 'Mengapa batas peringatan dini belum ditetapkan dalam checklist mesin?',
          because: 'Karena jadwal Preventive Maintenance (PM) dan instruksi setup mesin belum diselaraskan dengan tren variasi proses.',
        },
        {
          why: 'Mengapa PM dan instruksi setup belum diselaraskan dengan tren proses?',
          because: 'Karena kajian keandalan mesin dan kalibrasi belum mengintegrasikan umpan balik hasil IPC produksi.',
        },
      ];
      branchRootCause =
        'Kontrol kesiapan mesin, verifikasi setup awal, dan jadwal pemeliharaan preventif/kalibrasi belum memadai.';
      break;
    case 'MATERIAL':
      stepDetails = [
        {
          why: `Mengapa ${caseContext} dapat terjadi terkait bahan baku atau kemas?`,
          because: `Karena karakteristik bahan yang digunakan menunjukkan variasi pada faktor: ${cleanFactor}.`,
        },
        {
          why: 'Mengapa variasi bahan baku atau kemas lolos ke lini produksi?',
          because: 'Karena parameter uji incoming QC dan verifikasi CoA belum cukup sensitif terhadap variasi lot tersebut.',
        },
        {
          why: 'Mengapa kriteria inspeksi incoming belum sensitif terhadap variasi tersebut?',
          because: 'Karena spesifikasi penerimaan material belum mencantumkan rentang uji fungsional yang spesifik.',
        },
        {
          why: 'Mengapa spesifikasi penerimaan material belum diperbarui?',
          because: 'Karena umpan balik hasil produksi terhadap performa lot pemasok belum ditindaklanjuti dalam evaluasi vendor.',
        },
        {
          why: 'Mengapa evaluasi teknis pemasok belum menutup variasi antar-lot?',
          because: 'Karena sistem kualifikasi pemasok dan AQL incoming belum menghubungkan data CoA dengan performa proses di lini.',
        },
      ];
      branchRootCause =
        'Spesifikasi pemeriksaan incoming material dan kualifikasi konsistensi lot pemasok belum cukup ketat.';
      break;
    case 'ENVIRONMENT':
      stepDetails = [
        {
          why: `Mengapa ${caseContext} dapat dipengaruhi oleh kondisi lingkungan ruang?`,
          because: `Karena parameter lingkungan area kerja tidak stabil pada faktor: ${cleanFactor}.`,
        },
        {
          why: 'Mengapa kondisi suhu, kelembapan (RH), atau tekanan ruang keluar dari rentang ideal?',
          because: 'Karena sistem tata udara (HVAC) tidak langsung terkoreksi saat beban kerja ruang meningkat.',
        },
        {
          why: 'Mengapa deviasi kondisi ruang tidak segera ditangani sebelum proses terdampak?',
          because: 'Karena frekuensi pemantauan atau alarm batas waspada (alert limit) area belum terpicu tepat waktu.',
        },
        {
          why: 'Mengapa alarm atau batas waspada ruang belum efektif?',
          because: 'Karena pemetaan kondisi ruang (HVAC mapping) dan prosedur eskalasi penyimpangan lingkungan belum mutakhir.',
        },
        {
          why: 'Mengapa pemetaan dan eskalasi lingkungan belum mutakhir?',
          because: 'Karena sistem pemantauan lingkungan area produksi belum terintegrasi dalam verifikasi kesiapan ruang pra-produksi.',
        },
      ];
      branchRootCause =
        'Pemantauan batas waspada (alert limit) dan pengendalian stabilitas lingkungan ruang produksi belum responsif.';
      break;
    case 'METHOD':
    default:
      stepDetails = [
        {
          why: `Mengapa ${caseContext} dapat terjadi dalam pelaksanaan prosedur kerja?`,
          because: `Karena pelaksanaan metode/prosedur mengalami celah pada faktor: ${cleanFactor}.`,
        },
        {
          why: 'Mengapa prosedur yang ada tidak mencegah terjadinya deviasi tersebut?',
          because: 'Karena parameter kontrol kritis dan urutan verifikasi belum dirinci secara eksplisit di dalam SOP/BMR.',
        },
        {
          why: 'Mengapa detail verifikasi parameter kritis belum tercantum di SOP/BMR?',
          because: 'Karena kajian risiko proses sebelumnya belum memetakan skenario variasi operasional di lapangan.',
        },
        {
          why: 'Mengapa kajian risiko proses belum diperbarui sesuai kondisi lapangan?',
          because: 'Karena peninjauan dokumen berkala belum mengintegrasikan temuan inspeksi IPC dan audit lini secara menyeluruh.',
        },
        {
          why: 'Mengapa peninjauan dokumen berkala belum menutup celah kontrol proses?',
          because: 'Karena sistem pengendalian dokumen mutu (SOP/IK/BMR) belum mewajibkan verifikasi ganda pada titik kontrol berisiko tinggi.',
        },
      ];
      branchRootCause =
        'Prosedur tetap (SOP/BMR) belum mengakomodasi pengendalian dan verifikasi parameter kritis secara spesifik.';
      break;
  }

  return {
    stepDetails,
    steps: stepDetails.map((d) => formatWhyStepString(d)),
    branchRootCause,
  };
}

export function buildCpkbTemplateDraft(
  payload: RcaCapaAiAnalyzeRequest
): RcaCapaAiAnalysisResult {
  const isFishbone = payload.analysisStage === 'FISHBONE';
  const title = payload.title || 'Penyimpangan Proses Kosmetik';
  const selectedCauses = Array.isArray(payload.selectedCauses) ? payload.selectedCauses : [];
  const primaryFactor: FishboneFactorCategory =
    selectedCauses[0]?.category ||
    (payload.category === 'MATERIAL'
      ? 'MATERIAL'
      : payload.category === 'MACHINE'
      ? 'MACHINE'
      : 'METHOD');

  const concreteFindings = (payload.departmentInvestigations || []).filter((d) => {
    const f = String(d?.findings || '').trim();
    return Boolean(f) && !/^belum (diisi|ada catatan)/i.test(f) && !/^tidak berdampak/i.test(f);
  });
  const hasConcreteFinding = concreteFindings.length > 0;
  const leadFindingSnippet = concreteFindings
    .map((d) => `[${d.department || 'Kajian'}] ${String(d.findings || '').trim()}`)
    .join('; ')
    .slice(0, 260);

  const hypotheses: RcaCapaAiHypothesisItem[] = [
    {
      id: `fb-method-${Date.now()}-1`,
      category: 'METHOD',
      factorTitle: `Prosedur / instruksi kerja pada ${title} belum mengatur batas verifikasi parameter kritis secara rinci.`,
      investigationNotes:
        hasConcreteFinding && primaryFactor === 'METHOD'
          ? `Bukti kajian: ${leadFindingSnippet}`
          : 'Periksa kepatuhan operator terhadap Catatan Pengolahan Batch (CPB/BMR) dan kelengkapan poin pemeriksaan IPC.',
      status: hasConcreteFinding && primaryFactor === 'METHOD' ? 'SELECTED' : 'INVESTIGATING',
    },
    {
      id: `fb-man-${Date.now()}-2`,
      category: 'MAN',
      factorTitle: 'Konsistensi pemahaman operator lini terhadap parameter kritis proses CPKB.',
      investigationNotes:
        hasConcreteFinding && primaryFactor === 'MAN'
          ? `Bukti kajian: ${leadFindingSnippet}`
          : 'Evaluasi catatan pelatihan (training record), absensi briefing batch, dan kualifikasi personel pelaksana.',
      status: hasConcreteFinding && primaryFactor === 'MAN' ? 'SELECTED' : 'INVESTIGATING',
    },
    {
      id: `fb-machine-${Date.now()}-3`,
      category: 'MACHINE',
      factorTitle: 'Akurasi alat ukur atau kestabilan setting mesin selama operasi berlangsung.',
      investigationNotes:
        hasConcreteFinding && primaryFactor === 'MACHINE'
          ? `Bukti kajian: ${leadFindingSnippet}`
          : 'Verifikasi sertifikat kalibrasi terbaru, checklist setup awal, dan log pemeliharaan preventif mesin.',
      status: hasConcreteFinding && primaryFactor === 'MACHINE' ? 'SELECTED' : 'INVESTIGATING',
    },
    {
      id: `fb-material-${Date.now()}-4`,
      category: 'MATERIAL',
      factorTitle: 'Variasi karakteristik bahan baku / kemas antar lot pemasok.',
      investigationNotes:
        hasConcreteFinding && primaryFactor === 'MATERIAL'
          ? `Bukti kajian: ${leadFindingSnippet}`
          : 'Periksa Certificate of Analysis (CoA) vendor dan catatan pengujian incoming QC untuk lot terkait.',
      status: hasConcreteFinding && primaryFactor === 'MATERIAL' ? 'SELECTED' : 'INVESTIGATING',
    },
    {
      id: `fb-env-${Date.now()}-5`,
      category: 'ENVIRONMENT',
      factorTitle: 'Stabilitas kondisi ruang produksi (suhu, RH, perbedaan tekanan HVAC).',
      investigationNotes:
        hasConcreteFinding && primaryFactor === 'ENVIRONMENT'
          ? `Bukti kajian: ${leadFindingSnippet}`
          : 'Periksa log sheet monitoring ruangan harian pada jam berlangsungnya batch terkait.',
      status: hasConcreteFinding && primaryFactor === 'ENVIRONMENT' ? 'SELECTED' : 'INVESTIGATING',
    },
  ];

  const whyChains: RcaCapaAiWhyChainItem[] = isFishbone
    ? []
    : (selectedCauses.length > 0
        ? selectedCauses
        : [
            {
              hypothesisId: hypotheses[0].id,
              category: primaryFactor,
              factorTitle: hypotheses[0].factorTitle,
              investigationNotes: hypotheses[0].investigationNotes,
            },
          ]
      ).map((cause, idx) => {
        const built = buildWhyStepsForCause(title, cause.category, cause.factorTitle);
        return {
          hypothesisId: cause.hypothesisId || `sel-${idx + 1}`,
          category: cause.category,
          causeTitle: cause.factorTitle,
          steps: built.steps,
          stepDetails: built.stepDetails,
          branchRootCause: built.branchRootCause,
        };
      });

  const leadDetails = whyChains[0]?.stepDetails || [];
  const formatLead = (idx: number) => {
    const d = leadDetails[idx];
    if (!d) return '';
    return d.why && d.because ? `${d.why} ${d.because}` : d.why || d.because;
  };

  return {
    problemStatement: `Terjadi penyimpangan pada ${title} (${payload.caseNumber || 'KASUS-CPKB'}) yang memengaruhi parameter mutu produk.`,
    fiveWhys: {
      why1: formatLead(0),
      why2: formatLead(1),
      why3: formatLead(2),
      why4: formatLead(3),
      why5: formatLead(4),
    },
    fishbone5M: {
      primaryFactor,
      man: 'Evaluasi konsistensi pemahaman & kualifikasi operator terhadap parameter kritis.',
      machine: 'Verifikasi akurasi alat ukur, setting awal, dan status kalibrasi/PM mesin.',
      material: 'Periksa konsistensi lot bahan baku/kemas dan hasil pengujian incoming QC/CoA.',
      method: 'Review kejelasan instruksi kerja pada SOP/BMR dan frekuensi pemeriksaan IPC.',
      environment: 'Tinjau log monitoring suhu, RH, dan tekanan ruangan selama proses.',
    },
    fishboneHypotheses: hypotheses,
    whyChains,
    rootCauseSummary: isFishbone
      ? ''
      : whyChains.map((c) => c.branchRootCause).filter(Boolean).join(' ') ||
        'Dokumen sistem mutu (SOP/BMR) dan kontrol proses belum sepenuhnya mencegah variasi parameter kritis.',
    analyticalNotes:
      'Draf awal disusun menggunakan kerangka standar CPKB/BPOM GMP untuk disesuaikan dengan bukti investigasi lapangan oleh tim QA.',
    suggestedEffectivenessCriteria: isFishbone
      ? ''
      : 'Tidak ditemukan penyimpangan serupa pada 3–5 batch produksi beruntun disertai bukti verifikasi implementasi CAPA.',
    capaRecommendations: isFishbone
      ? []
      : [
          ...(payload.capaScope !== 'PREVENTIVE_PRIMARY'
            ? [
                {
                  actionType: 'CORRECTIVE' as const,
                  title: 'Evaluasi Disposisi & Pengujian Ulang Batch Terdampak',
                  description:
                    'Lakukan pemeriksaan ulang sampel pertinggal/IPC dan tetapkan disposisi batch terdampak sesuai prosedur QA.',
                  recommendedDepartment: 'quality',
                  suggestedDueDays: 5,
                  rationale:
                    'Memastikan seluruh produk dari batch terdampak memenuhi spesifikasi mutu sebelum rilis.',
                },
              ]
            : []),
          {
            actionType: 'PREVENTIVE',
            title: 'Pemutakhiran SOP / Instruksi Kerja Parameter Kritis (BMR)',
            description:
              'Revisi SOP/BMR untuk menambahkan batas toleransi dan verifikasi ganda sebelum memulai proses.',
            recommendedDepartment: 'rnd',
            suggestedDueDays: 14,
            rationale:
              'Mencegah terulangnya deviasi melalui penguatan standar prosedur kerja.',
          },
          {
            actionType: 'PREVENTIVE',
            title: 'Penyegaran Pelatihan Operator & Verifikasi Kepatuhan Lini',
            description:
              'Laksanakan sosialisasi revisi SOP kepada operator terkait disertai daftar hadir dan evaluasi pemahaman.',
            recommendedDepartment: 'production',
            suggestedDueDays: 10,
            rationale:
              'Memastikan personel pelaksana konsisten menjalankan titik kontrol kritis CPKB.',
          },
        ],
  };
}

export const qualityAiService = {
  buildCpkbTemplateDraft,
  async analyzeRootCauseAndCapa(
    payload: RcaCapaAiAnalyzeRequest,
    actorNik: string
  ): Promise<RcaCapaAiAnalysisResult> {
    const cleanNik = String(actorNik || '').trim();
    if (!cleanNik) {
      throw new Error('Identitas pengguna (NIK) tidak ditemukan untuk menjalankan Asisten AI.');
    }

    let res: Response;
    try {
      res = await fetch('/api/ai/analyze-rca-capa', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-lms-nik': cleanNik,
        },
        body: JSON.stringify(payload),
      });
    } catch (networkErr: any) {
      throw new Error(
        networkErr?.message
          ? `Koneksi ke server Asisten AI gagal: ${networkErr.message}`
          : 'Koneksi ke server Asisten AI terputus. Periksa jaringan atau server aplikasi.'
      );
    }

    const rawBodyText = await res.text().catch(() => '');
    let data: any = {};
    if (rawBodyText) {
      try {
        data = JSON.parse(rawBodyText);
      } catch {
        data = {};
      }
    }

    if (!res.ok || !data?.success || !data?.analysis) {
      if (res.status === 504) {
        throw new Error(
          data?.error ||
            'Permintaan analisa AI melebihi batas waktu server (HTTP 504). Silakan coba ulangi atau ringkas arahan fokus.'
        );
      }
      throw new Error(
        data?.error || `Gagal menjalankan analisa AI (HTTP ${res.status}).`
      );
    }

    return data.analysis as RcaCapaAiAnalysisResult;
  },
};
