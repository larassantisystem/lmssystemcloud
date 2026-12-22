export type RetainedSampleCategory = 'raw_material' | 'packaging' | 'finished_goods';

export type RetainedSampleStatus = 'ACTIVE' | 'STABILITY_DUE' | 'EXPIRING_SOON' | 'EXPIRED' | 'DISPOSED';

export interface StabilityMilestone {
  id: string;
  milestoneName: string; // e.g. '3 Bulan', '6 Bulan', '9 Bulan', '12 Bulan', '18 Bulan', '24 Bulan'
  targetDate: string;
  status: 'PENDING' | 'PASSED' | 'FAILED';
  testedBy?: string;
  testedDate?: string;
  notes?: string;
}

export interface RetainedSampleRecord {
  id: string;
  sampleCode: string;
  sampleName: string;
  category: RetainedSampleCategory;
  masterProductId?: string;
  masterVariantId?: string;
  masterPackagingId?: string;
  packagingCode?: string;
  packagingName?: string;
  batchNumber: string;
  internalLotNumber?: string;
  quantity: number;
  unit: string;
  rackLocation: string; // e.g. 'Rack R-01 (Suhu Ruang)', 'Rack C-03 (Accelerated)'
  storageCondition: string; // 'Suhu Ruang (25°C)', 'Chamber 40°C/75%RH', 'Cold Storage (2-8°C)'
  samplingDate?: string;
  expirationDate: string; // Full YYYY-MM-DD (end of month for finished_goods)
  expirationMonth?: string; // YYYY-MM for finished_goods
  retentionPeriodMonths: number; // e.g. 36 months from samplingDate, or 12 months post-expiry for finished_goods
  retentionDeadlineDate?: string; // Computed YYYY-MM-DD when retention period ends
  status: RetainedSampleStatus;
  stabilityMilestones: StabilityMilestone[];
  sampledBy: string;
  sampledByNik?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  disposalDate?: string;
  disposalReason?: string;
  disposedBy?: string;
}

export interface RetainedAutoCleanupLog {
  id: string;
  sampleCode: string;
  sampleName: string;
  batchNumber: string;
  rackLocation: string;
  retentionDeadlineDate: string;
  cleanedAt: string;
  reason: string;
}

export interface RetainedSampleStats {
  totalSamples: number;
  activeSamples: number;
  expiringSoonCount: number;
  stabilityDueCount: number;
  expiredCount: number;
  disposedCount: number;
}
