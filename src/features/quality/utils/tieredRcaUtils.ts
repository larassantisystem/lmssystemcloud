import {
  FishboneFactorCategory,
  FishboneHypothesisItem,
  FishboneHypothesisStatus,
  RootCauseAnalysis,
  WhyChainBranch,
  WhyStepDetail,
} from '../types/deviationTypes';
import { Fishbone5MData } from '../types/complaintTypes';

export const FISHBONE_CATEGORY_META: ReadonlyArray<{
  key: FishboneFactorCategory;
  shortLabel: string;
  label: string;
  placeholder: string;
}> = [
  {
    key: 'MAN',
    shortLabel: 'Man',
    label: 'Man (Personel / Operator)',
    placeholder: 'Contoh: Operator belum melakukan verifikasi parameter setting sebelum start line...',
  },
  {
    key: 'MACHINE',
    shortLabel: 'Machine',
    label: 'Machine (Mesin / Peralatan)',
    placeholder: 'Contoh: Sensor torsi capping mengalami drift atau nozzle filling tersumbat...',
  },
  {
    key: 'MATERIAL',
    shortLabel: 'Material',
    label: 'Material (Bahan Baku / Kemas)',
    placeholder: 'Contoh: Ketebalan liner tutup botol berbeda antar lot pemasok...',
  },
  {
    key: 'METHOD',
    shortLabel: 'Method',
    label: 'Method (Prosedur / SOP)',
    placeholder: 'Contoh: SOP inspeksi visual IPC belum mengatur frekuensi sampling per jam...',
  },
  {
    key: 'ENVIRONMENT',
    shortLabel: 'Environment',
    label: 'Environment (Lingkungan / HVAC)',
    placeholder: 'Contoh: Kelembapan ruang pengemasan sekunder melebihi batas 65% RH...',
  },
];

export const FISHBONE_CATEGORY_LABEL_MAP: Record<FishboneFactorCategory, string> = {
  MAN: 'Man (Personel)',
  MACHINE: 'Machine (Peralatan)',
  MATERIAL: 'Material (Bahan/Kemas)',
  METHOD: 'Method (Prosedur/SOP)',
  ENVIRONMENT: 'Environment (Lingkungan)',
};

export const FISHBONE_STATUS_LABELS: Record<FishboneHypothesisStatus, string> = {
  INVESTIGATING: 'Investigasi',
  ELIMINATED: 'Gugur',
  SELECTED: 'Terpilih',
};

export function generateRcaId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function parseWhyStepString(raw: string): WhyStepDetail {
  const clean = String(raw || '').trim();
  if (!clean) return { why: '', because: '' };

  const structuredMatch = clean.match(/^Why:\s*(.*?)\s*\|\s*Because:\s*(.*)$/i);
  if (structuredMatch) {
    return {
      why: structuredMatch[1].trim(),
      because: structuredMatch[2].trim(),
    };
  }

  const whyOnlyMatch = clean.match(/^Why:\s*(.*)$/i);
  if (whyOnlyMatch) {
    return { why: whyOnlyMatch[1].trim(), because: '' };
  }

  const becauseOnlyMatch = clean.match(/^Because:\s*(.*)$/i);
  if (becauseOnlyMatch) {
    return { why: '', because: becauseOnlyMatch[1].trim() };
  }

  const withoutPrefix = clean.replace(/^Why\s*\d+\s*:\s*/i, '').trim();
  const qAndBecause = withoutPrefix.match(/^(.*?\?)\s*(?:—|-|\|)?\s*((?:Karena|Because|Sebab)\b.*)$/i);
  if (qAndBecause) {
    return {
      why: qAndBecause[1].trim(),
      because: qAndBecause[2].trim(),
    };
  }

  const qAndRest = withoutPrefix.match(/^(.*?\?)\s+(.+)$/);
  if (qAndRest) {
    return {
      why: qAndRest[1].trim(),
      because: qAndRest[2].trim(),
    };
  }

  if (withoutPrefix.endsWith('?')) {
    return { why: withoutPrefix, because: '' };
  }

  return { why: '', because: withoutPrefix };
}

export function formatWhyStepString(pair: WhyStepDetail): string {
  const w = String(pair?.why || '').trim();
  const b = String(pair?.because || '').trim();
  if (w && b) return `Why: ${w} | Because: ${b}`;
  if (w) return `Why: ${w}`;
  if (b) return `Because: ${b}`;
  return '';
}

export function getWhyBranchStepDetails(
  branch?: { steps?: string[]; stepDetails?: WhyStepDetail[] } | null
): WhyStepDetail[] {
  if (Array.isArray(branch?.stepDetails) && branch.stepDetails.length > 0) {
    return branch.stepDetails.map((d) => ({
      why: String(d?.why ?? ''),
      because: String(d?.because ?? ''),
    }));
  }
  if (Array.isArray(branch?.steps) && branch.steps.length > 0) {
    return branch.steps.map((s) => parseWhyStepString(String(s ?? '')));
  }
  return [{ why: '', because: '' }];
}

export interface NormalizedTieredRcaState {
  problemStatement: string;
  primaryFactor: FishboneFactorCategory;
  hypotheses: FishboneHypothesisItem[];
  whyChains: WhyChainBranch[];
  summary: string;
}

export function normalizeTieredRcaState(params: {
  rootCause?: RootCauseAnalysis | null;
  fishbone5M?: Fishbone5MData | null;
  fallbackProblemStatement?: string;
  fallbackSummary?: string;
}): NormalizedTieredRcaState {
  const rc = params.rootCause || undefined;
  const fb = rc?.fishbone5M || params.fishbone5M || undefined;
  const primaryFactor: FishboneFactorCategory =
    fb?.primaryFactor || rc?.category || 'METHOD';
  const problemStatement =
    rc?.problemStatement || params.fallbackProblemStatement || '';
  const summary = rc?.summary || params.fallbackSummary || '';

  const legacyWhys = [rc?.why1, rc?.why2, rc?.why3, rc?.why4, rc?.why5]
    .map((w) => String(w || '').trim())
    .filter(Boolean);

  let hypotheses: FishboneHypothesisItem[] = [];
  if (Array.isArray(rc?.fishboneHypotheses)) {
    hypotheses = rc.fishboneHypotheses.map((item) => ({
      id: item.id || generateRcaId('fb'),
      category: item.category || 'METHOD',
      factorTitle: String(item.factorTitle || ''),
      investigationNotes: String(item.investigationNotes || ''),
      status:
        item.status === 'SELECTED' || item.status === 'ELIMINATED'
          ? item.status
          : 'INVESTIGATING',
      updatedAt: item.updatedAt,
    }));
  } else {
    const legacyPairs = (
      [
        { cat: 'MAN', text: String(fb?.man || '').trim() },
        { cat: 'MACHINE', text: String(fb?.machine || '').trim() },
        { cat: 'MATERIAL', text: String(fb?.material || '').trim() },
        { cat: 'METHOD', text: String(fb?.method || '').trim() },
        { cat: 'ENVIRONMENT', text: String(fb?.environment || '').trim() },
      ] as Array<{ cat: FishboneFactorCategory; text: string }>
    ).filter((p) => Boolean(p.text));

    if (legacyPairs.length > 0) {
      const hasPrimaryWithText = legacyPairs.some((p) => p.cat === primaryFactor);
      hypotheses = legacyPairs.map((pair, index) => {
        const isPrimaryMatch = hasPrimaryWithText
          ? pair.cat === primaryFactor
          : index === 0;
        const status: FishboneHypothesisStatus =
          isPrimaryMatch && legacyWhys.length > 0 ? 'SELECTED' : 'INVESTIGATING';
        return {
          id: generateRcaId(`fb-${pair.cat.toLowerCase()}`),
          category: pair.cat,
          factorTitle: pair.text,
          investigationNotes:
            isPrimaryMatch && legacyWhys.length > 0
              ? 'Dipilih dari analisa RCA sebelumnya untuk pendalaman Why.'
              : '',
          status,
        };
      });
    } else if (legacyWhys.length > 0) {
      hypotheses = [
        {
          id: generateRcaId('fb-legacy'),
          category: primaryFactor,
          factorTitle: legacyWhys[0],
          investigationNotes: 'Migrasi otomatis dari analisa 5-Why sebelumnya.',
          status: 'SELECTED',
        },
      ];
    }
  }

  let whyChains: WhyChainBranch[] = [];
  if (Array.isArray(rc?.whyChains)) {
    whyChains = rc.whyChains.map((branch) => {
      const linkedHyp = hypotheses.find((h) => h.id === branch.hypothesisId);
      const stepDetails = getWhyBranchStepDetails(branch);
      const steps = stepDetails.map((d) => formatWhyStepString(d));
      return {
        id: branch.id || generateRcaId('why'),
        hypothesisId: branch.hypothesisId,
        category: linkedHyp?.category || branch.category || 'METHOD',
        causeTitle: linkedHyp?.factorTitle || branch.causeTitle || '',
        steps: steps.some(Boolean) ? steps : [''],
        stepDetails,
        branchRootCause: String(branch.branchRootCause || ''),
      };
    });
  } else if (legacyWhys.length > 0) {
    const firstSelected =
      hypotheses.find((h) => h.status === 'SELECTED') || hypotheses[0];
    if (firstSelected) {
      if (firstSelected.status !== 'SELECTED') {
        firstSelected.status = 'SELECTED';
      }
      const stepDetails = legacyWhys.map((w) => parseWhyStepString(w));
      whyChains = [
        {
          id: generateRcaId('why'),
          hypothesisId: firstSelected.id,
          category: firstSelected.category,
          causeTitle: firstSelected.factorTitle,
          steps: stepDetails.map((d) => formatWhyStepString(d)),
          stepDetails,
          branchRootCause: legacyWhys[legacyWhys.length - 1] || '',
        },
      ];
    }
  }

  // Ensure every SELECTED hypothesis has a synced WhyChainBranch
  const ensuredBranches = ensureWhyBranchesForSelected(hypotheses, whyChains);

  return {
    problemStatement,
    primaryFactor,
    hypotheses,
    whyChains: ensuredBranches,
    summary,
  };
}

export function ensureWhyBranchesForSelected(
  hypotheses: FishboneHypothesisItem[],
  currentBranches: WhyChainBranch[]
): WhyChainBranch[] {
  const nextBranches = currentBranches.map((b) => {
    const hyp = hypotheses.find((h) => h.id === b.hypothesisId);
    const stepDetails = getWhyBranchStepDetails(b);
    if (!hyp) {
      return {
        ...b,
        stepDetails,
      };
    }
    return {
      ...b,
      category: hyp.category,
      causeTitle: hyp.factorTitle,
      stepDetails,
    };
  });

  for (const hyp of hypotheses) {
    if (hyp.status === 'SELECTED') {
      const exists = nextBranches.some((b) => b.hypothesisId === hyp.id);
      if (!exists) {
        const defaultDetails: WhyStepDetail[] = [
          { why: '', because: '' },
          { why: '', because: '' },
        ];
        nextBranches.push({
          id: generateRcaId('why'),
          hypothesisId: hyp.id,
          category: hyp.category,
          causeTitle: hyp.factorTitle,
          steps: ['', ''],
          stepDetails: defaultDetails,
          branchRootCause: '',
        });
      }
    }
  }

  // Remove branches whose hypothesis was completely deleted
  const validHypIds = new Set(hypotheses.map((h) => h.id));
  return nextBranches.filter((b) => validHypIds.has(b.hypothesisId));
}

export function mergeAiWhyChainsWithSelectedHypotheses(
  hypotheses: FishboneHypothesisItem[],
  currentBranches: WhyChainBranch[],
  aiWhyChains: Array<{
    hypothesisId?: string;
    category: FishboneFactorCategory;
    causeTitle: string;
    steps: string[];
    stepDetails?: WhyStepDetail[];
    branchRootCause: string;
  }>
): WhyChainBranch[] {
  const selectedHypotheses = hypotheses.filter((h) => h.status === 'SELECTED');
  const usedHypIds = new Set<string>();
  const replacedBranchByHypId = new Map<string, WhyChainBranch>();

  for (const chain of aiWhyChains) {
    const cleanTitle = String(chain.causeTitle || '').trim().toLowerCase();
    const matched =
      (chain.hypothesisId
        ? selectedHypotheses.find(
            (h) => !usedHypIds.has(h.id) && h.id === chain.hypothesisId
          )
        : undefined) ||
      selectedHypotheses.find(
        (h) =>
          !usedHypIds.has(h.id) &&
          h.category === chain.category &&
          h.factorTitle.trim().toLowerCase() === cleanTitle
      ) ||
      selectedHypotheses.find(
        (h) => !usedHypIds.has(h.id) && h.category === chain.category
      ) ||
      selectedHypotheses.find((h) => !usedHypIds.has(h.id));

    if (!matched) continue;
    usedHypIds.add(matched.id);

    const prevBranch = currentBranches.find((b) => b.hypothesisId === matched.id);
    const rawDetails = getWhyBranchStepDetails(chain).filter(
      (d) => d.why.trim() || d.because.trim()
    );
    const finalDetails = rawDetails.length > 0 ? rawDetails : [{ why: '', because: '' }];
    const steps = finalDetails.map((d) => formatWhyStepString(d)).filter(Boolean);
    const lastDetail = finalDetails[finalDetails.length - 1];

    replacedBranchByHypId.set(matched.id, {
      id: prevBranch?.id || generateRcaId('why'),
      hypothesisId: matched.id,
      category: matched.category,
      causeTitle: matched.factorTitle,
      steps: steps.length > 0 ? steps : [''],
      stepDetails: finalDetails,
      branchRootCause: String(
        chain.branchRootCause || lastDetail?.because || steps[steps.length - 1] || ''
      ).trim(),
    });
  }

  const merged: WhyChainBranch[] = currentBranches.map((b) =>
    replacedBranchByHypId.has(b.hypothesisId)
      ? (replacedBranchByHypId.get(b.hypothesisId) as WhyChainBranch)
      : b
  );

  for (const [hypId, branch] of replacedBranchByHypId.entries()) {
    if (!merged.some((b) => b.hypothesisId === hypId)) {
      merged.push(branch);
    }
  }

  return ensureWhyBranchesForSelected(hypotheses, merged);
}

export function getActiveWhyBranches(
  hypotheses: FishboneHypothesisItem[],
  whyChains: WhyChainBranch[]
): WhyChainBranch[] {
  const categoryOrder: Record<FishboneFactorCategory, number> = {
    MAN: 0,
    MACHINE: 1,
    MATERIAL: 2,
    METHOD: 3,
    ENVIRONMENT: 4,
  };

  const selectedHypotheses = hypotheses
    .filter((h) => h.status === 'SELECTED')
    .sort((a, b) => categoryOrder[a.category] - categoryOrder[b.category]);

  return selectedHypotheses
    .map((hyp) => {
      const branch = whyChains.find((b) => b.hypothesisId === hyp.id);
      if (!branch) {
        const defaultDetails: WhyStepDetail[] = [{ why: '', because: '' }];
        return {
          id: generateRcaId('why'),
          hypothesisId: hyp.id,
          category: hyp.category,
          causeTitle: hyp.factorTitle || FISHBONE_CATEGORY_LABEL_MAP[hyp.category],
          steps: [''],
          stepDetails: defaultDetails,
          branchRootCause: '',
        };
      }
      const stepDetails = getWhyBranchStepDetails(branch);
      return {
        ...branch,
        category: hyp.category,
        causeTitle: hyp.factorTitle || FISHBONE_CATEGORY_LABEL_MAP[hyp.category],
        stepDetails,
      };
    });
}

export function buildSyncedRootCausePayload(params: {
  problemStatement: string;
  primaryFactor: FishboneFactorCategory;
  hypotheses: FishboneHypothesisItem[];
  whyChains: WhyChainBranch[];
  summary: string;
}): {
  rootCause: RootCauseAnalysis;
  fishbone5M: Fishbone5MData;
} {
  const cleanHypotheses = params.hypotheses
    .filter((h) => h.factorTitle.trim() || h.investigationNotes.trim())
    .map((h) => ({
      ...h,
      factorTitle: h.factorTitle.trim(),
      investigationNotes: h.investigationNotes.trim(),
    }));

  const activeBranches = getActiveWhyBranches(cleanHypotheses, params.whyChains).map(
    (b) => {
      const cleanedDetails = getWhyBranchStepDetails(b)
        .map((d) => ({
          why: d.why.trim(),
          because: d.because.trim(),
        }))
        .filter((d) => Boolean(d.why || d.because));
      const formattedSteps = cleanedDetails
        .map((d) => formatWhyStepString(d))
        .filter(Boolean);
      return {
        ...b,
        stepDetails: cleanedDetails,
        steps: formattedSteps,
        branchRootCause: b.branchRootCause?.trim() || undefined,
      };
    }
  );

  // Preserve draft branches for hypotheses still in INVESTIGATING in case user toggles back
  const keptBranches = [
    ...activeBranches.map((b) => ({
      ...b,
      steps: b.steps.length > 0 ? b.steps : [''],
      stepDetails:
        b.stepDetails && b.stepDetails.length > 0
          ? b.stepDetails
          : [{ why: '', because: '' }],
    })),
    ...params.whyChains.filter((b) => {
      const hyp = cleanHypotheses.find((h) => h.id === b.hypothesisId);
      if (!hyp || hyp.status === 'SELECTED') return false;
      const details = getWhyBranchStepDetails(b);
      return (
        details.some((d) => d.why.trim().length > 0 || d.because.trim().length > 0) ||
        Boolean(b.branchRootCause?.trim())
      );
    }),
  ];

  const summarizeCategory = (cat: FishboneFactorCategory): string => {
    const items = cleanHypotheses.filter((h) => h.category === cat && h.factorTitle);
    if (items.length === 0) return '';
    return items
      .map((item) => {
        const tag =
          item.status === 'SELECTED'
            ? '[Terpilih]'
            : item.status === 'ELIMINATED'
            ? '[Gugur]'
            : '[Investigasi]';
        return item.investigationNotes
          ? `${tag} ${item.factorTitle} (${item.investigationNotes})`
          : `${tag} ${item.factorTitle}`;
      })
      .join('; ');
  };

  const fishbone5M: Fishbone5MData = {
    primaryFactor: params.primaryFactor,
    man: summarizeCategory('MAN'),
    machine: summarizeCategory('MACHINE'),
    material: summarizeCategory('MATERIAL'),
    method: summarizeCategory('METHOD'),
    environment: summarizeCategory('ENVIRONMENT'),
  };

  const leadDetails = activeBranches[0]?.stepDetails || [];
  const formatLegacyWhy = (idx: number) => {
    const d = leadDetails[idx];
    if (!d) return undefined;
    const text = d.why && d.because ? `${d.why} ${d.because}` : d.why || d.because;
    return text || undefined;
  };
  const why5Overflow =
    leadDetails.length > 5
      ? leadDetails
          .slice(4)
          .map((d) => (d.why && d.because ? `${d.why} ${d.because}` : d.why || d.because))
          .filter(Boolean)
          .join(' -> ')
      : formatLegacyWhy(4);

  const rootCause: RootCauseAnalysis = {
    method: 'TIERED_FISHBONE_WHY',
    category: params.primaryFactor,
    problemStatement: params.problemStatement.trim(),
    why1: formatLegacyWhy(0),
    why2: formatLegacyWhy(1),
    why3: formatLegacyWhy(2),
    why4: formatLegacyWhy(3),
    why5: why5Overflow,
    fishbone5M,
    fishboneHypotheses: cleanHypotheses,
    whyChains: keptBranches,
    summary: params.summary.trim(),
  };

  return { rootCause, fishbone5M };
}
