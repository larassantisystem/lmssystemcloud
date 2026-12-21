import { Department, UserProfile } from '../../types';
import { qualityService } from '../../features/quality/qualityService';
import { isComplaintOverdue } from '../../features/quality/types/complaintTypes';
import { getCapaOverdueDays } from '../../features/quality/types/capaTypes';
import {
  getDeviationSlaOverdueDays,
  isDeviationV2,
} from '../../features/quality/types/deviationTypes';
import { googleDriveService, DriveArchiveQueueItem } from '../google/googleDriveService';

export interface DepartmentNotificationItem {
  id: string;
  department: Department;
  subTab?: string;
  title: string;
  message: string;
  urgency: 'critical' | 'warning' | 'info' | 'success';
  timestamp: string;
  isRead: boolean;
  actionLabel?: string;
  linkTo?: { tab: string; subTab?: string } | string;
}

export interface DepartmentNotificationCounts {
  all: number;
  warehouse: number;
  quality: number;
  ppic: number;
  production: number;
  procurement: number;
  sales: number;
  rnd: number;
  admin: number;
  complaints?: number;
  capa?: number;
  deviations?: number;
}

export interface DashboardNotificationSummaryStats {
  qcPendingLabCount: number;
  qcPendingQmCount: number;
  whQuarantineCount: number;
  whUnderTestingCount: number;
  whAwaitingAuthCount: number;
  whRevertedCount: number;
  whReleasedCount: number;
  whRejectedCount: number;
  whShelvingCount: number;
  formulaActiveCount: number;
  formulaDraftCount: number;
  activeComplaintCount: number;
  criticalComplaintCount: number;
  activeCapaCount: number;
  overdueCapaCount: number;
  waitingQaCapaCount: number;
  activeDeviationCount: number;
  overdueDeviationCount: number;
}

export interface DashboardTableCounts {
  rawMaterialsCount: number;
  packagingCount: number;
  productsCount: number;
  formulasCount: number;
  grnCount: number;
  qcCount: number;
  stockMovementsCount: number;
}

let inMemoryReadNotificationIds: string[] = [];
let cachedNotifications: DepartmentNotificationItem[] = [];
let cachedSummaryStats: DashboardNotificationSummaryStats = {
  qcPendingLabCount: 0,
  qcPendingQmCount: 0,
  whQuarantineCount: 0,
  whUnderTestingCount: 0,
  whAwaitingAuthCount: 0,
  whRevertedCount: 0,
  whReleasedCount: 0,
  whRejectedCount: 0,
  whShelvingCount: 0,
  formulaActiveCount: 0,
  formulaDraftCount: 0,
  activeComplaintCount: 0,
  criticalComplaintCount: 0,
  activeCapaCount: 0,
  overdueCapaCount: 0,
  waitingQaCapaCount: 0,
  activeDeviationCount: 0,
  overdueDeviationCount: 0,
};
let lastNotificationsFetchTime = 0;
let pendingNotificationsPromise: Promise<DepartmentNotificationItem[]> | null = null;
let cachedTableCounts: DashboardTableCounts | null = null;
let lastTableCountsFetchTime = 0;
let pendingTableCountsPromise: Promise<DashboardTableCounts | null> | null = null;
const NOTIF_CACHE_TTL_MS = 10 * 60 * 1000; // 10 menit in-memory cache untuk Cloudflare D1

function safeJsonParse<T>(val: any, fallback: T): T {
  if (val && typeof val === 'object') return val as T;
  if (typeof val === 'string' && val.trim()) {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export const departmentNotificationService = {
  invalidateCache: () => {
    lastNotificationsFetchTime = 0;
    lastTableCountsFetchTime = 0;
  },

  getSummaryStatsSnapshot: (): DashboardNotificationSummaryStats => {
    return cachedSummaryStats;
  },

  getDashboardTableCounts: async (forceRefresh = false): Promise<DashboardTableCounts | null> => {
    if (!forceRefresh && cachedTableCounts && (Date.now() - lastTableCountsFetchTime < NOTIF_CACHE_TTL_MS)) {
      return cachedTableCounts;
    }
    if (!forceRefresh && pendingTableCountsPromise) {
      return pendingTableCountsPromise;
    }
    const run = fetch('/api/dashboard/counts')
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.counts) {
          cachedTableCounts = {
            rawMaterialsCount: Number(json.counts.rawMaterialsCount || 0),
            packagingCount: Number(json.counts.packagingCount || 0),
            productsCount: Number(json.counts.productsCount || 0),
            formulasCount: Number(json.counts.formulasCount || 0),
            grnCount: Number(json.counts.grnCount || 0),
            qcCount: Number(json.counts.qcCount || 0),
            stockMovementsCount: Number(json.counts.stockMovementsCount || 0),
          };
          lastTableCountsFetchTime = Date.now();
          return cachedTableCounts;
        }
        return cachedTableCounts;
      })
      .catch(() => cachedTableCounts)
      .finally(() => {
        if (pendingTableCountsPromise === run) pendingTableCountsPromise = null;
      });
    if (!forceRefresh) pendingTableCountsPromise = run;
    return run;
  },

  /**
   * Fetch all active notifications based on lightweight /api/notifications/summary endpoint
   * (zero full-table scans on packaging_materials, raw_materials, or closed history)
   */
  getNotifications: async (forceRefresh = false): Promise<DepartmentNotificationItem[]> => {
    if (!forceRefresh && cachedNotifications.length > 0 && (Date.now() - lastNotificationsFetchTime < NOTIF_CACHE_TTL_MS)) {
      return cachedNotifications;
    }

    if (!forceRefresh && pendingNotificationsPromise) {
      return pendingNotificationsPromise;
    }

    const loadAll = async (): Promise<DepartmentNotificationItem[]> => {
      const readIds = [...inMemoryReadNotificationIds];
      const items: DepartmentNotificationItem[] = [];

      try {
        const [summaryRes, qcEventNotifs, driveStatusRes, driveQueueRes] = await Promise.all([
          fetch('/api/notifications/summary')
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
          Promise.resolve(qualityService.getNotifications()),
          googleDriveService.refreshServerStatus().catch(() => null),
          googleDriveService.getArchiveQueue(false).catch(() => ({
            items: [] as DriveArchiveQueueItem[],
            summary: { queued: 0, processing: 0, failed: 0, archived: 0 },
          })),
        ]);

        // --- 0. Google Drive Server Connection & Pending PDF Queue Alerts ---
        const pendingDriveQueue = (driveQueueRes?.items || []).filter((i) => i.status !== 'ARCHIVED');
        const driveSnapshot = googleDriveService.getServerStatusSnapshot();
        const driveDisconnected = driveStatusRes ? !driveStatusRes.connected : !driveSnapshot.isConnected;
        const driveErrCode = driveStatusRes?.errorCode || driveSnapshot.errorCode;

        if (driveDisconnected || pendingDriveQueue.length > 0) {
          const queuedCount = pendingDriveQueue.length;
          const isTokenExpired = driveErrCode === 'REFRESH_TOKEN_INVALID' || driveErrCode === 'DRIVE_NOT_CONFIGURED';
          const alertTitle = driveDisconnected
            ? `PERINGATAN DRIVE: Koneksi ${driveSnapshot.accountEmail} Terputus${queuedCount > 0 ? ` (${queuedCount} PDF Diantrekan)` : ''}`
            : `ANTREAN ARSIP DRIVE: ${queuedCount} PDF Sedang Diproses Otomatis`;

          const alertMsg = driveDisconnected
            ? `${
                queuedCount > 0
                  ? `${queuedCount} berkas PDF resmi tersimpan di antrean pengarsipan dan akan diunggah otomatis begitu koneksi pulih. `
                  : 'Ekspor PDF berikutnya akan otomatis masuk antrean pengarsipan. '
              }${
                isTokenExpired
                  ? 'Penyebab: Token OAuth kedaluwarsa/dicabut (pastikan OAuth Consent Screen berstatus "In Production" dan perbarui token server sekali).'
                  : driveStatusRes?.message || driveSnapshot.statusMessage || 'Menunggu pemulihan koneksi server Google Drive.'
              }`
            : `${queuedCount} dokumen PDF resmi sedang disinkronkan otomatis ke Google Drive.`;

          items.push({
            id: `drive-status-alert-${driveDisconnected ? 'disc' : 'conn'}-${queuedCount}`,
            department: 'quality',
            title: alertTitle,
            message: alertMsg,
            urgency: driveDisconnected ? 'critical' : 'warning',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`drive-status-alert-${driveDisconnected ? 'disc' : 'conn'}-${queuedCount}`),
            actionLabel: 'Lihat Status & Antrean Drive',
            linkTo: 'open-google-drive',
          });
        }

        // --- 1. QC Broadcast & Event Notifications (e.g. QM Revert to Lab, Release, Reject) ---
        if (Array.isArray(qcEventNotifs)) {
          qcEventNotifs.forEach((ev) => {
            const isRevert = ev.title?.toLowerCase().includes('dikembalikan') || ev.title?.toLowerCase().includes('revert') || ev.title?.toLowerCase().includes('revisi');
            const isReject = ev.title?.toLowerCase().includes('reject') || ev.title?.toLowerCase().includes('ditolak');
            const isRelease = ev.title?.toLowerCase().includes('release') || ev.title?.toLowerCase().includes('lolos');

            items.push({
              id: `qc-event-${ev.id}`,
              department: 'quality',
              subTab: isRevert ? 'testing' : isRelease || isReject ? 'archive' : 'queue',
              title: ev.title,
              message: ev.message,
              urgency: isRevert ? 'warning' : isReject ? 'critical' : isRelease ? 'success' : 'info',
              timestamp: ev.timestamp || new Date().toISOString(),
              isRead: ev.isRead || readIds.includes(`qc-event-${ev.id}`),
              actionLabel: isRevert ? 'Buka Form Uji Lab (Revisi)' : isRelease || isReject ? 'Buka Dokumen CoA' : 'Lihat Detail QC',
            });
          });
        }

        // --- 2. QC Real-time State Queues ---
        const activeQcReports: any[] = Array.isArray(summaryRes?.activeQcReports) ? summaryRes.activeQcReports : [];
        const queueItems = activeQcReports.filter((r) => r.status === 'QUARANTINE');
        const testingItems = activeQcReports.filter((r) => r.status === 'QUALITY_CONTROL_PROCESS');
        const approvalItems = activeQcReports.filter((r) => r.status === 'AWAITING_QM_AUTHORIZATION');

        const revertedInTesting = activeQcReports.filter(
          (r) => r.status === 'QUALITY_CONTROL_PROCESS' && Boolean(r.revert_reason || r.qmRevertToLabReason)
        );

        if (revertedInTesting.length > 0) {
          revertedInTesting.forEach((rev) => {
            const revReason = rev.revert_reason || rev.qmRevertToLabReason;
            const revAt = rev.reverted_at || rev.qmRevertToLabAt || rev.updated_at || 'now';
            const lotNum = rev.lot_internal_number || rev.grn_number || rev.lotInternalNumber || rev.grnNumber;
            const matName = rev.material_name || rev.materialName || '';
            const revId = `qc-rev-${rev.id}-${revAt}`;
            items.push({
              id: revId,
              department: 'quality',
              subTab: 'testing',
              title: `PERBAIKAN UJI LAB: ${lotNum} (${matName})`,
              message: `Quality Manager mengembalikan lot ini untuk revisi uji lab: "${revReason}".`,
              urgency: 'warning',
              timestamp: revAt === 'now' ? new Date().toISOString() : revAt,
              isRead: readIds.includes(revId),
              actionLabel: 'Input Hasil Uji Ulang',
            });
          });
        }

        if (queueItems.length > 0) {
          items.push({
            id: `qc-queue-summary-${queueItems.length}`,
            department: 'quality',
            subTab: 'queue',
            title: `${queueItems.length} Material Menunggu Sampling QC`,
            message: `Ada ${queueItems.length} lot kedatangan GRN baru di area karantina yang memerlukan pengambilan sampel lab.`,
            urgency: 'info',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`qc-queue-summary-${queueItems.length}`),
            actionLabel: 'Buka Antrean Sampling',
          });
        }

        if (testingItems.length > 0 && revertedInTesting.length === 0) {
          items.push({
            id: `qc-test-summary-${testingItems.length}`,
            department: 'quality',
            subTab: 'testing',
            title: `${testingItems.length} Pengujian Lab Sedang Berjalan`,
            message: `Parameter uji sedang dianalisis oleh analis QC. Segera selesaikan input hasil CoA.`,
            urgency: 'info',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`qc-test-summary-${testingItems.length}`),
            actionLabel: 'Input Hasil Uji Lab',
          });
        }

        if (approvalItems.length > 0) {
          items.push({
            id: `qc-appr-summary-${approvalItems.length}`,
            department: 'quality',
            subTab: 'approval',
            title: `PERHATIAN QM: ${approvalItems.length} Laporan Menunggu Otorisasi`,
            message: `Laporan analisa QC telah selesai diuji dan membutuhkan tanda tangan digital Quality Manager.`,
            urgency: 'critical',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`qc-appr-summary-${approvalItems.length}`),
            actionLabel: 'Otorisasi Sekarang',
          });
        }

        // --- 3. Warehouse Notifications ---
        const grnCounts = summaryRes?.grnCounts || {};
        const passedShelvingCount = Number(grnCounts.shelvingNeeded || 0);
        const quarantineCount = Number(grnCounts.quarantine || 0);
        const underTestingGrnCount = Number(grnCounts.underTesting ?? testingItems.length);
        const awaitingAuthGrnCount = Number(grnCounts.awaitingAuth ?? approvalItems.length);
        const revertedGrnCount = Number(grnCounts.reverted || 0);
        const rejectedCount = Number(grnCounts.rejected || 0);
        const releasedCount = Number(grnCounts.released || 0);

        if (passedShelvingCount > 0) {
          items.push({
            id: `wh-shelve-${passedShelvingCount}`,
            department: 'warehouse',
            subTab: 'relocation',
            title: `${passedShelvingCount} Lot Lolos QC Perlu Pemindahan Rak`,
            message: `Material telah diotorisasi Rilis oleh Quality Manager. Silakan atur posisi rak rilis fisik melalui fitur Pemindahan Lokasi.`,
            urgency: 'success',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`wh-shelve-${passedShelvingCount}`),
            actionLabel: 'Buka Pemindahan Lokasi',
          });
        }

        if (quarantineCount > 0) {
          items.push({
            id: `wh-grn-${quarantineCount}`,
            department: 'warehouse',
            subTab: 'inbound',
            title: `${quarantineCount} Penerimaan GRN Terdaftar`,
            message: `Penerimaan barang telah diverifikasi koli dan terpasang label Karantina Kuning CPKB.`,
            urgency: 'info',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`wh-grn-${quarantineCount}`),
            actionLabel: 'Lihat Daftar GRN',
          });
        }

        if (rejectedCount > 0) {
          items.push({
            id: `wh-reject-${rejectedCount}`,
            department: 'warehouse',
            subTab: 'stock-raw',
            title: `PERINGATAN: ${rejectedCount} Lot Ditolak QC (Reject)`,
            message: `Material tidak memenuhi syarat CPKB. Segera amankan di Ruang Karantina B & koordinasikan retur dengan Purchasing.`,
            urgency: 'critical',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`wh-reject-${rejectedCount}`),
            actionLabel: 'Buka Lokasi Reject',
          });
        }

        // --- 4. RnD Notifications ---
        const formulaCounts = summaryRes?.formulaCounts || {};
        const activeFormulasCount = Number(formulaCounts.active || 0);
        const draftFormulasCount = Number(formulaCounts.draft || 0);

        cachedSummaryStats = {
          ...cachedSummaryStats,
          qcPendingLabCount: queueItems.length + testingItems.length,
          qcPendingQmCount: approvalItems.length,
          whQuarantineCount: quarantineCount,
          whUnderTestingCount: underTestingGrnCount,
          whAwaitingAuthCount: awaitingAuthGrnCount,
          whRevertedCount: revertedGrnCount,
          whReleasedCount: releasedCount,
          whRejectedCount: rejectedCount,
          whShelvingCount: passedShelvingCount,
          formulaActiveCount: activeFormulasCount,
          formulaDraftCount: draftFormulasCount,
          activeComplaintCount: 0,
          criticalComplaintCount: 0,
          activeCapaCount: 0,
          overdueCapaCount: 0,
          waitingQaCapaCount: 0,
          activeDeviationCount: 0,
          overdueDeviationCount: 0,
        };

        if (draftFormulasCount > 0) {
          items.push({
            id: `rnd-draft-formulas-${draftFormulasCount}`,
            department: 'rnd',
            subTab: 'formula',
            title: `${draftFormulasCount} Formulasi Bulk Dalam Pengembangan (Draft)`,
            message: `Ada formulasi kosmetik yang sedang dalam tahap uji coba skala lab dan kajian stabilitas bulk.`,
            urgency: 'info',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`rnd-draft-formulas-${draftFormulasCount}`),
            actionLabel: 'Buka Formula Bulk',
          });
        }

        items.push({
          id: 'rnd-master-specs-01',
          department: 'rnd',
          subTab: 'materials',
          title: `Master Data Material CPKB Terintegrasi (${activeFormulasCount} Formula Aktif)`,
          message: 'Spesifikasi parameter organoleptik, pH, viskositas, dan kadar aktif sinkron otomatis dengan QC lab.',
          urgency: 'info',
          timestamp: new Date().toISOString(),
          isRead: readIds.includes('rnd-master-specs-01'),
          actionLabel: 'Kelola Master Material',
        });

        // --- 5. Procurement Notifications ---
        if (rejectedCount > 0) {
          items.push({
            id: `proc-return-${rejectedCount}`,
            department: 'procurement',
            subTab: 'po-list',
            title: `${rejectedCount} Lot Bahan Butuh Penggantian Vendor`,
            message: `Ada material reject dari QC yang memerlukan penerbitan klaim retur atau re-order ke supplier.`,
            urgency: 'warning',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`proc-return-${rejectedCount}`),
            actionLabel: 'Buka Purchase Orders',
          });
        }

        // --- 6. PPIC Notifications ---
        items.push({
          id: 'ppic-mrp-01',
          department: 'ppic',
          subTab: 'mrp',
          title: 'Jadwal Kalkulasi MRP & Alokasi Bets',
          message: 'Kalkulasi kebutuhan stok bahan baku dan kemas untuk rencana produksi minggu ini.',
          urgency: 'info',
          timestamp: new Date().toISOString(),
          isRead: readIds.includes('ppic-mrp-01'),
          actionLabel: 'Buka Kalkulator MRP',
        });

        // --- 7. Production Notifications ---
        if (releasedCount > 0) {
          items.push({
            id: `prod-weigh-${releasedCount}`,
            department: 'production',
            subTab: 'batch-mixing',
            title: `${releasedCount} Lot Bahan Baku Siap Ditimbang`,
            message: 'Material berstatus RILIS siap diambil untuk peracikan formula batch mixing di ruang bersih.',
            urgency: 'info',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`prod-weigh-${releasedCount}`),
            actionLabel: 'Buka Ruang Mixing',
          });
        }

        // --- 8. Admin Notifications ---
        items.push({
          id: 'admin-audit-01',
          department: 'admin',
          subTab: 'audit',
          title: 'Integritas Audit Trail & CPKB Compliance',
          message: 'Rekam jejak tanda tangan digital Quality Manager & mutasi stok tersimpan aman.',
          urgency: 'info',
          timestamp: new Date().toISOString(),
          isRead: readIds.includes('admin-audit-01'),
          actionLabel: 'Buka Log Audit',
        });

        // --- 9. Complaint Handling & Independent Investigation Task Notifications ---
        const rawComplaints: any[] = Array.isArray(summaryRes?.activeComplaints) ? summaryRes.activeComplaints : [];
        const activeComplaints = rawComplaints
          .map((row: any) => {
            const parsedInv = safeJsonParse<any>(row.investigation_json ?? row.investigation, {});
            return {
              id: row.id,
              complaintNumber: row.complaint_number || row.complaintNumber,
              productName: row.product_name || row.productName,
              batchNumber: row.batch_number || row.batchNumber,
              severity: row.severity,
              sourceType: row.source_type || row.sourceType,
              status: row.status,
              slaDueAt: row.sla_due_at || row.slaDueAt,
              customerName: parsedInv.customerName || row.customer_company || row.reporter_name || '-',
              createdAt: row.created_at || row.createdAt || new Date().toISOString(),
              updatedAt: row.updated_at || row.updatedAt || new Date().toISOString(),
              investigation: parsedInv,
            };
          })
          .filter((c) => c.status !== 'CLOSED' && c.status !== 'REJECTED');

        if (activeComplaints.length > 0) {
          const criticalOrOverdue = activeComplaints.filter(
            (c) => c.severity === 'CRITICAL' || c.sourceType === 'ADVERSE_EVENT' || isComplaintOverdue(c)
          );
          items.push({
            id: `cmp-active-summary-${activeComplaints.length}`,
            department: 'complaints',
            title:
              criticalOrOverdue.length > 0
                ? `PERHATIAN KELUHAN: ${criticalOrOverdue.length} Kasus Kritis / Lewat SLA`
                : `${activeComplaints.length} Tiket Keluhan Pelanggan Sedang Berjalan`,
            message: `Terdapat ${activeComplaints.length} tiket keluhan aktif pada alur penanganan 10 tahap CPKB.`,
            urgency: criticalOrOverdue.length > 0 ? 'critical' : 'warning',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`cmp-active-summary-${activeComplaints.length}`),
            actionLabel: 'Buka Complaint Handling',
          });

          activeComplaints.forEach((cp) => {
            if (cp.status === 'NEW_COMPLAINT') {
              const qaNewId = `cmp-new-${cp.id}`;
              items.push({
                id: qaNewId,
                department: 'quality',
                subTab: 'complaints',
                title: `KELUHAN BARU (${cp.complaintNumber}): ${cp.productName}`,
                message: `Keluhan dari ${cp.customerName} (Batch ${cp.batchNumber}) menunggu QA Assessment (Step 2).`,
                urgency: cp.severity === 'CRITICAL' ? 'critical' : 'warning',
                timestamp: cp.createdAt,
                isRead: readIds.includes(qaNewId),
                actionLabel: 'Buka QA Assessment',
                linkTo: { tab: 'complaints' },
              });
            }

            (cp.investigation?.investigationTasks || []).forEach((task: any) => {
              if (task.status === 'ASSIGNED' || task.status === 'RETURNED') {
                const taskNotifId = `cmp-task-${cp.id}-${task.id}-${task.status}-${task.revisionCount}`;
                items.push({
                  id: taskNotifId,
                  department: task.department as Department,
                  title:
                    task.status === 'RETURNED'
                      ? `REVISI INVESTIGASI (${cp.complaintNumber}): ${task.title}`
                      : `TUGAS INVESTIGASI (${cp.complaintNumber}): ${task.title}`,
                  message:
                    task.status === 'RETURNED'
                      ? `QA mengembalikan hasil investigasi (${task.departmentLabel}): "${task.qaReviewNote || 'Mohon lengkapi bukti & analisis'}"`
                      : `QA menugaskan ${task.departmentLabel} untuk ${cp.productName} (Batch ${cp.batchNumber}): "${task.instruction}"`,
                  urgency: cp.severity === 'CRITICAL' || task.status === 'RETURNED' ? 'critical' : 'warning',
                  timestamp: task.qaReviewedAt || task.assignedAt,
                  isRead: readIds.includes(taskNotifId),
                  actionLabel: 'Isi Hasil di Complaint Handling',
                  linkTo: { tab: 'complaints' },
                });
              } else if (task.status === 'SUBMITTED') {
                const reviewNotifId = `cmp-qa-rev-${cp.id}-${task.id}-${task.submittedAt || ''}`;
                items.push({
                  id: reviewNotifId,
                  department: 'quality',
                  subTab: 'complaints',
                  title: `REVIEW INVESTIGASI QA (${cp.complaintNumber}): ${task.departmentLabel}`,
                  message: `${task.departmentLabel} telah mengirim hasil investigasi "${task.title}". Silakan evaluasi di Step 6.`,
                  urgency: cp.severity === 'CRITICAL' ? 'critical' : 'info',
                  timestamp: task.submittedAt || cp.updatedAt,
                  isRead: readIds.includes(reviewNotifId),
                  actionLabel: 'Review Hasil Investigasi',
                  linkTo: { tab: 'complaints' },
                });
              }
            });
          });
        }

        // --- 10. Centralized CAPA Control Center Notifications ---
        const rawCapas: any[] = Array.isArray(summaryRes?.activeCapas) ? summaryRes.activeCapas : [];
        const activeCapas = rawCapas
          .map((row: any) => ({
            id: row.id,
            capaNumber: row.capa_number || row.capaNumber,
            title: row.title,
            department: row.department,
            assigneeName: row.assignee_name || row.assigneeName || '-',
            dueDate: row.due_date || row.dueDate || '',
            status: row.status,
            rejectionReason: row.rejection_reason || row.rejectionReason,
            completedAt: row.completed_at || row.completedAt,
            createdAt: row.created_at || row.createdAt || new Date().toISOString(),
            updatedAt: row.updated_at || row.updatedAt || new Date().toISOString(),
          }))
          .filter((c) => c.status !== 'VERIFIED');

        if (activeCapas.length > 0) {
          const overdueCapas = activeCapas.filter((c) => getCapaOverdueDays(c) > 0);
          const waitingQaCapas = activeCapas.filter((c) => c.status === 'COMPLETED');

          items.push({
            id: `capa-control-summary-${activeCapas.length}-${overdueCapas.length}-${waitingQaCapas.length}`,
            department: 'capa',
            title:
              overdueCapas.length > 0
                ? `ALERT CAPA TERLAMBAT: ${overdueCapas.length} Tindakan Lewat Tenggat`
                : `${activeCapas.length} Tindakan CAPA Aktif Berjalan`,
            message: `${overdueCapas.length} terlambat · ${waitingQaCapas.length} menunggu verifikasi QA · Klik untuk pantau Kontrol CAPA.`,
            urgency: overdueCapas.length > 0 ? 'critical' : waitingQaCapas.length > 0 ? 'warning' : 'info',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(`capa-control-summary-${activeCapas.length}-${overdueCapas.length}-${waitingQaCapas.length}`),
            actionLabel: 'Buka Kontrol CAPA',
            linkTo: { tab: 'capa' },
          });

          activeCapas.forEach((c) => {
            const overdueDays = getCapaOverdueDays(c);
            const picDept = (c.department || 'production') as Department;

            if (c.status === 'OPEN' || c.status === 'IN_PROGRESS') {
              const picNotifId = `capa-pic-${c.id}-${c.status}-${overdueDays > 0 ? 'od' : 'ok'}`;
              items.push({
                id: picNotifId,
                department: picDept,
                title:
                  overdueDays > 0
                    ? `CAPA TERLAMBAT ${overdueDays} HARI (${c.capaNumber})`
                    : c.rejectionReason
                    ? `REVISI CAPA DARI QA (${c.capaNumber})`
                    : `TUGAS CAPA PIC (${c.capaNumber}): ${c.assigneeName}`,
                message: `${c.title} · Target selesai ${c.dueDate}${
                  c.rejectionReason ? ` · Catatan revisi QA: "${c.rejectionReason}"` : ''
                }`,
                urgency: overdueDays > 0 ? 'critical' : c.rejectionReason ? 'warning' : 'info',
                timestamp: c.updatedAt || c.createdAt,
                isRead: readIds.includes(picNotifId),
                actionLabel: 'Kerjakan di Menu CAPA',
                linkTo: { tab: 'capa' },
              });
            } else if (c.status === 'COMPLETED') {
              const qaNotifId = `capa-qa-${c.id}-${c.completedAt || c.updatedAt}`;
              items.push({
                id: qaNotifId,
                department: 'quality',
                subTab: 'capa',
                title: `VERIFIKASI QA CAPA (${c.capaNumber}): ${c.title}`,
                message: `PIC ${c.assigneeName} telah menyelesaikan tindakan CAPA ini. Mohon verifikasi efektivitas & tutup CAPA.`,
                urgency: overdueDays > 0 ? 'critical' : 'warning',
                timestamp: c.completedAt || c.updatedAt,
                isRead: readIds.includes(qaNotifId),
                actionLabel: 'Verifikasi di Menu CAPA',
                linkTo: { tab: 'capa' },
              });
            }
          });
        }

        // --- 11. Deviation Reports & Cross-Department Reviews ---
        const rawDeviations: any[] = Array.isArray(summaryRes?.activeDeviations) ? summaryRes.activeDeviations : [];
        const activeDeviations = rawDeviations
          .map((row: any) => {
            const workflowData = safeJsonParse<any>(row.workflow_json ?? row.workflowData, null);
            const schemaVersion = Number(row.schema_version || workflowData?.schemaVersion || 1);
            return {
              id: row.id,
              deviationNumber: row.deviation_number || row.deviationNumber,
              title: row.title,
              severity: row.severity,
              status: row.status,
              initiatorName: row.initiator_name || row.initiatorName || '-',
              schemaVersion,
              workflowData,
              createdAt: row.created_at || row.createdAt || new Date().toISOString(),
              updatedAt: row.updated_at || row.updatedAt || new Date().toISOString(),
            };
          })
          .filter((d) => d.status !== 'CLOSED');

        if (activeDeviations.length > 0) {
          const overdueOrCriticalDevs = activeDeviations.filter(
            (d) => d.severity === 'CRITICAL' || getDeviationSlaOverdueDays(d as any) > 0
          );
          items.push({
            id: `dev-active-summary-${activeDeviations.length}-${overdueOrCriticalDevs.length}`,
            department: 'deviations',
            title:
              overdueOrCriticalDevs.length > 0
                ? `PERHATIAN DEVIASI: ${overdueOrCriticalDevs.length} Kasus Kritis / Lewat SLA`
                : `${activeDeviations.length} Laporan Deviasi Mutu Aktif`,
            message: `Terdapat ${activeDeviations.length} laporan deviasi berjalan yang memerlukan tindak lanjut.`,
            urgency: overdueOrCriticalDevs.length > 0 ? 'critical' : 'warning',
            timestamp: new Date().toISOString(),
            isRead: readIds.includes(
              `dev-active-summary-${activeDeviations.length}-${overdueOrCriticalDevs.length}`
            ),
            actionLabel: 'Buka Pelaporan Deviasi',
            linkTo: { tab: 'deviations' },
          });

          activeDeviations.forEach((dev) => {
            if (!isDeviationV2(dev as any) || !dev.workflowData) return;

            if (!dev.workflowData.qaTriage?.validated) {
              const qaTriageId = `dev-triage-${dev.id}`;
              items.push({
                id: qaTriageId,
                department: 'quality',
                subTab: 'deviations',
                title: `DEVIASI BARU (${dev.deviationNumber}): ${dev.title}`,
                message: `Dilaporkan oleh ${dev.initiatorName}. Menunggu Verifikasi QA & Pengamanan Batch (Tahap 2).`,
                urgency: dev.severity === 'CRITICAL' ? 'critical' : 'warning',
                timestamp: dev.createdAt,
                isRead: readIds.includes(qaTriageId),
                actionLabel: 'Verifikasi di Pelaporan Deviasi',
                linkTo: { tab: 'deviations' },
              });
            }

            (dev.workflowData.deptReviews || []).forEach((rev: any) => {
              if (rev.status === 'PENDING' || rev.status === 'RETURNED') {
                const revId = `dev-dept-${dev.id}-${rev.department}-${rev.status}-${rev.revisionCount}`;
                items.push({
                  id: revId,
                  department: rev.department as Department,
                  title:
                    rev.status === 'RETURNED'
                      ? `REVISI KAJIAN DEVIASI (${dev.deviationNumber}): ${dev.title}`
                      : `KAJIAN DAMPAK DEVIASI (${dev.deviationNumber}): ${dev.title}`,
                  message:
                    rev.status === 'RETURNED'
                      ? `QA mengembalikan kajian ${rev.departmentLabel}: "${rev.qaReviewNote || 'Mohon lengkapi kajian dampak'}"`
                      : `Departemen ${rev.departmentLabel} diminta mengisi kajian dampak di Tahap 3 Pelaporan Deviasi.`,
                  urgency:
                    dev.severity === 'CRITICAL' || rev.status === 'RETURNED' ? 'critical' : 'warning',
                  timestamp: rev.qaReviewedAt || dev.updatedAt,
                  isRead: readIds.includes(revId),
                  actionLabel: 'Isi Kajian Deviasi',
                  linkTo: { tab: 'deviations' },
                });
              } else if (rev.status === 'SUBMITTED') {
                const qaRevId = `dev-qa-rev-${dev.id}-${rev.department}-${rev.reviewDate || ''}`;
                items.push({
                  id: qaRevId,
                  department: 'quality',
                  subTab: 'deviations',
                  title: `REVIEW KAJIAN QA (${dev.deviationNumber}): ${rev.departmentLabel}`,
                  message: `${rev.departmentLabel} mengirim hasil kajian dampak untuk "${dev.title}". Evaluasi di Tahap 3.`,
                  urgency: dev.severity === 'CRITICAL' ? 'critical' : 'info',
                  timestamp: rev.reviewDate || dev.updatedAt,
                  isRead: readIds.includes(qaRevId),
                  actionLabel: 'Review Kajian Dept',
                  linkTo: { tab: 'deviations' },
                });
              }
            });
          });
        }

        const criticalComplaintsCount = activeComplaints.filter(
          (c) => c.severity === 'CRITICAL' || c.sourceType === 'ADVERSE_EVENT' || isComplaintOverdue(c)
        ).length;
        const overdueCapasCount = activeCapas.filter((c) => getCapaOverdueDays(c) > 0).length;
        const waitingQaCapasCount = activeCapas.filter((c) => c.status === 'COMPLETED').length;
        const overdueOrCriticalDevsCount = activeDeviations.filter(
          (d) => d.severity === 'CRITICAL' || getDeviationSlaOverdueDays(d as any) > 0
        ).length;

        cachedSummaryStats = {
          ...cachedSummaryStats,
          activeComplaintCount: activeComplaints.length,
          criticalComplaintCount: criticalComplaintsCount,
          activeCapaCount: activeCapas.length,
          overdueCapaCount: overdueCapasCount,
          waitingQaCapaCount: waitingQaCapasCount,
          activeDeviationCount: activeDeviations.length,
          overdueDeviationCount: overdueOrCriticalDevsCount,
        };
      } catch (err) {
        console.error('Error computing departmental notifications:', err);
      }

      cachedNotifications = items;
      lastNotificationsFetchTime = Date.now();
      return items;
    };

    const runPromise = loadAll().finally(() => {
      if (pendingNotificationsPromise === runPromise) {
        pendingNotificationsPromise = null;
      }
    });
    if (!forceRefresh) {
      pendingNotificationsPromise = runPromise;
    }
    return runPromise;
  },

  /**
   * Compute badge count for each department based on user permissions
   */
  getCounts: async (user?: UserProfile | null): Promise<DepartmentNotificationCounts> => {
    const notifications = await departmentNotificationService.getNotifications();

    let visibleNotifs = notifications;
    if (user) {
      visibleNotifs = notifications.filter((n) => {
        if (user.role === 'admin' || user.department === 'management' || user.department === 'admin') {
          return true;
        }
        if (
          n.id.startsWith('drive-status-alert-') &&
          (user.department === 'quality' || user.department === 'warehouse' || user.role === 'manager' || user.role === 'supervisor')
        ) {
          return true;
        }
        if (user.department === n.department) {
          return true;
        }
        if (
          n.department === 'capa' &&
          (user.department === 'quality' || user.role === 'manager' || user.role === 'supervisor')
        ) {
          return true;
        }
        if (user.specificAccess?.some((p) => p.moduleId === n.department)) {
          return true;
        }
        return false;
      });
    }

    const unread = visibleNotifs.filter((n) => !n.isRead);

    const counts: DepartmentNotificationCounts = {
      all: unread.length,
      warehouse: unread.filter((n) => n.department === 'warehouse').length,
      quality: unread.filter((n) => n.department === 'quality').length,
      ppic: unread.filter((n) => n.department === 'ppic').length,
      production: unread.filter((n) => n.department === 'production').length,
      procurement: unread.filter((n) => n.department === 'procurement').length,
      sales: unread.filter((n) => n.department === 'sales').length,
      rnd: unread.filter((n) => n.department === 'rnd').length,
      admin: unread.filter((n) => n.department === 'admin').length,
      complaints: unread.filter((n) => n.department === 'complaints').length,
      capa: unread.filter((n) => n.department === 'capa').length,
      deviations: unread.filter((n) => n.department === 'deviations').length,
    };

    return counts;
  },

  /**
   * Mark all or specific notification as read
   */
  markAsRead: (id?: string) => {
    if (id) {
      if (!inMemoryReadNotificationIds.includes(id)) {
        inMemoryReadNotificationIds.push(id);
      }
      if (id.startsWith('qc-event-')) {
        const rawId = id.replace('qc-event-', '');
        qualityService.markNotificationAsRead(rawId);
      }
    } else {
      departmentNotificationService.getNotifications().then((all) => {
        inMemoryReadNotificationIds = all.map((n) => n.id);
        const qcList = qualityService.getNotifications();
        qcList.forEach((q) => qualityService.markNotificationAsRead(q.id));
      });
    }
  },
};
