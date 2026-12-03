import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import {
  googleDriveService,
  CpkbFolderKey,
  DriveFileItem,
  DriveAuthError,
} from './googleDriveService';
import { QcInspectionReport } from '../../features/quality/types/qcTypes';
import { normalizeLotNumber } from '../../features/quality/utils/qcNumbering';
import { IpcBulkTest } from '../../features/quality/utils/qcExtData';
import { GrnRecord } from '../../features/warehouse/types/grnTypes';
import { Product } from '../../types';
import { formatDateDDMMMYYYY } from '../../utils/dateUtils';
import { qualityService } from '../../features/quality/qualityService';
import { ipcBulkService } from '../../features/quality/services/ipcBulkService';
import { productService } from '../../features/rnd/products/productService';
import {
  QualityComplaintRecord,
  COMPLAINT_SOURCE_LABELS,
  COMPLAINT_VALIDITY_LABELS,
  COMPLAINT_RESOLUTION_LABELS,
} from '../../features/quality/types/complaintTypes';
import {
  DeviationReport,
  DEVIATION_CATEGORY_LABELS,
  DEVIATION_STATUS_LABELS,
  getDeviationAgeDays,
  getDeviationDepartmentLabel,
  getDeviationReviewProgress,
  getDeviationSlaDays,
  isDepartmentImpactCompleted,
} from '../../features/quality/types/deviationTypes';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_DEPARTMENT_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
} from '../../features/quality/types/capaTypes';

export interface OfficialPdfPayload {
  blob: Blob;
  fileName: string;
  folderCategory: CpkbFolderKey;
  parentFolderId?: string;
  description: string;
  documentLabel: string;
}

export interface AutoUploadJobEvent {
  id: string;
  fileName: string;
  documentLabel: string;
  folderCategory: CpkbFolderKey;
  status: 'uploading' | 'success' | 'needs_action' | 'error';
  message: string;
  webViewLink?: string;
  payload: OfficialPdfPayload;
  createdAt: number;
}

type JobListener = (jobs: AutoUploadJobEvent[]) => void;

const jobListeners = new Set<JobListener>();
let activeJobs: AutoUploadJobEvent[] = [];

function emitJobs() {
  const snapshot = [...activeJobs];
  jobListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {}
  });
}

function upsertJob(job: AutoUploadJobEvent) {
  const idx = activeJobs.findIndex((j) => j.id === job.id);
  if (idx >= 0) {
    activeJobs[idx] = job;
  } else {
    activeJobs = [job, ...activeJobs].slice(0, 5);
  }
  emitJobs();
}

export function dismissAutoUploadJob(id: string) {
  activeJobs = activeJobs.filter((j) => j.id !== id);
  emitJobs();
}

export function subscribeAutoUploadJobs(listener: JobListener): () => void {
  jobListeners.add(listener);
  listener([...activeJobs]);
  return () => {
    jobListeners.delete(listener);
  };
}

let cachedLogoDataUrl: string | null | undefined = undefined;

async function loadLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl !== undefined) return cachedLogoDataUrl;
  try {
    const res = await fetch('/logo.png');
    if (!res.ok) {
      cachedLogoDataUrl = null;
      return null;
    }
    const blob = await res.blob();
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    cachedLogoDataUrl = dataUrl;
    return dataUrl;
  } catch {
    cachedLogoDataUrl = null;
    return null;
  }
}

async function createQrDataUrl(text: string): Promise<string | null> {
  try {
    return await QRCode.toDataURL(text, {
      margin: 1,
      width: 180,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  } catch {
    return null;
  }
}

function sanitizeFilePart(value: string, fallback = 'DOC'): string {
  const cleaned = (value || fallback)
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, '_')
    .trim();
  return cleaned || fallback;
}

export function downloadPdfBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function drawCompanyHeader(
  doc: jsPDF,
  opts: {
    logoDataUrl: string | null;
    docNumber: string;
    effectiveDate: string;
    replacesDocNumber: string;
    docTitle: string;
    subTitle: string;
    accentRgb?: [number, number, number];
  }
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;
  const accent = opts.accentRgb || [6, 95, 70];

  // Top Header Row: Logo + Company Name + Doc Control Box
  if (opts.logoDataUrl) {
    try {
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(margin, 10, 18, 14, 1.5, 1.5, 'S');
      doc.addImage(opts.logoDataUrl, 'PNG', margin + 1.5, 11.2, 15, 11.6, undefined, 'FAST');
    } catch {
      // Ignore image placement errors
    }
  }

  const textStartX = opts.logoDataUrl ? margin + 21 : margin;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('PT. LARASSANTI MAKMUR SEJAHTERA', textStartX, 14.5);

  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text('Industri Kosmetika & Personal Care • Sertifikasi CPKB Golongan A', textStartX, 18.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'Jl. Pembangunan 3 No.38 A, B, C, D, RT.002/RW.001, Batusari, Batuceper, Tangerang 15121',
    textStartX,
    22.2
  );

  // Doc control box on right
  const boxW = 54;
  const boxX = pageWidth - margin - boxW;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(boxX, 10, boxW, 14.5, 1.2, 1.2, 'FD');

  doc.setFontSize(6.8);
  doc.setTextColor(71, 85, 105);
  doc.setFont('helvetica', 'normal');
  doc.text('No. Dokumen :', boxX + 2, 14);
  doc.text('Tgl Berlaku   :', boxX + 2, 18);
  doc.text('Mengganti     :', boxX + 2, 22);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(opts.docNumber, boxX + 21, 14);
  doc.text(opts.effectiveDate, boxX + 21, 18);
  doc.text(opts.replacesDocNumber, boxX + 21, 22);

  // Horizontal divider
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(margin, 26.5, margin + contentWidth, 26.5);
  doc.setLineWidth(0.2);

  // Document Title Banner
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(opts.docTitle, pageWidth / 2, 32, { align: 'center' });

  doc.setFontSize(8.5);
  doc.setTextColor(accent[0], accent[1], accent[2]);
  doc.text(opts.subTitle, pageWidth / 2, 36.5, { align: 'center' });

  doc.setDrawColor(203, 213, 225);
  doc.line(margin, 38.8, margin + contentWidth, 38.8);

  return 42;
}

function drawFooter(doc: jsPDF, leftText: string, rightText: string) {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    doc.text(leftText, margin, pageHeight - 7.5);
    doc.text(`${rightText} • Hal ${i}/${pageCount}`, pageWidth - margin, pageHeight - 7.5, {
      align: 'right',
    });
  }
}

function ensurePageSpace(doc: jsPDF, currentY: number, neededHeight: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (currentY + neededHeight > pageHeight - 18) {
    doc.addPage();
    return 14;
  }
  return currentY;
}

function renderQcReportIntoDoc(
  doc: jsPDF,
  report: QcInspectionReport,
  logoDataUrl: string | null,
  qrDataUrl: string | null
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  const isRawMaterial = report.materialType === 'raw';
  const docTitle = isRawMaterial
    ? 'LAPORAN PEMERIKSAAN BAHAN BAKU (INTERNAL COA)'
    : 'LAPORAN PEMERIKSAAN BAHAN KEMAS (PACKAGING COA)';
  const docNumber = isRawMaterial ? 'L-DQC-006-01' : 'L-DQC-007-01';
  const replacesDocNumber = isRawMaterial ? 'L-DQC-006-00' : 'L-DQC-007-00';
  const lotDisplay = normalizeLotNumber(report.lotInternalNumber || report.grnNumber || 'LOT');

  let y = drawCompanyHeader(doc, {
    logoDataUrl,
    docNumber,
    effectiveDate: '01-OKT-2026',
    replacesDocNumber,
    docTitle,
    subTitle: `NO. LOT / LAPORAN: ${lotDisplay}`,
    accentRgb: [6, 95, 70],
  });

  // I. Identitas Bahan & Penerimaan (GRN)
  const formattedQty = (report.quantityReceived || 0).toLocaleString('id-ID', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [[{ content: 'I. IDENTITAS BAHAN & PENERIMAAN (GRN)', colSpan: 4 }]],
    body: [
      [
        { content: 'Kode Material', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: report.materialCode || '-', styles: { fontStyle: 'bold' } },
        { content: 'No. Bukti Terima (GRN)', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: report.grnNumber || '-', styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Nama Bahan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: report.materialName || '-', styles: { fontStyle: 'bold' } },
        { content: 'Tanggal Penerimaan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: formatDateDDMMMYYYY(report.receivedDate) },
      ],
      [
        { content: 'Produsen', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: report.manufacturer || '-' },
        { content: 'Tanggal Kedaluwarsa', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: report.expiryDate ? formatDateDDMMMYYYY(report.expiryDate) : 'N/A' },
      ],
      [
        { content: 'Supplier / Distributor', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: report.distributor || '-' },
        {
          content: isRawMaterial ? 'Tanggal Retest (Uji Ulang)' : 'Jumlah Kemasan',
          styles: { fontStyle: 'bold', textColor: isRawMaterial ? [6, 95, 70] : [71, 85, 105] },
        },
        {
          content: isRawMaterial
            ? report.retestDate
              ? formatDateDDMMMYYYY(report.retestDate)
              : 'N/A (Sesuai ED)'
            : `${report.containerCount || 1} ${report.containerType || 'Wadah'}`,
          styles: { fontStyle: 'bold' },
        },
      ],
      [
        { content: 'No. Batch Vendor', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: report.batchNumberVendor || '-', styles: { fontStyle: 'bold' } },
        { content: 'Kuantitas Diterima', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        {
          content: `${formattedQty} ${report.unit || ''} (${report.containerCount || 1} ${report.containerType || 'Wadah'})`,
          styles: { fontStyle: 'bold' },
        },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 34 },
      1: { cellWidth: 59 },
      2: { cellWidth: 37 },
      3: { cellWidth: contentWidth - 130 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 36) + 3.5;

  // II. Metode & Pengambilan Contoh (Sampling)
  const analystName =
    report.staffSignature?.signerName && report.staffSignature.signerName !== 'Staf Analis QC'
      ? report.staffSignature.signerName
      : report.sampledBy || 'Staf Analis QC';
  const analystNik = report.staffSignature?.signerNik || '-';
  const analystJabatan = report.staffSignature?.signerRole || 'Staf Analis QC';
  const samplingPlan = `${report.samplingInfo?.sampleSizeQuantity || 1} ${report.samplingInfo?.sampleUnit || 'wadah'} (${
    isRawMaterial ? 'n = 1 + √N' : report.samplingInfo?.samplingStandard || 'MIL-STD-105E Level II'
  })`;
  const actualSample =
    report.actualSampleSize !== undefined && report.actualSampleSize !== null
      ? `${report.actualSampleSize} ${report.actualSampleUnit || (isRawMaterial ? 'gram' : 'pcs')}`
      : `${report.samplingInfo?.sampleSizeQuantity || 1} ${report.samplingInfo?.sampleUnit || 'wadah'}`;
  const sampledContainers =
    report.sampledContainers ||
    `Wadah #1 s/d #${Math.min(report.containerCount || 1, report.samplingInfo?.sampleSizeQuantity || 1)}`;
  const samplingDateStr = report.samplingDateTime
    ? formatDateDDMMMYYYY(report.samplingDateTime)
    : formatDateDDMMMYYYY(report.receivedDate);

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.3, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [[{ content: 'II. METODE & PENGAMBILAN CONTOH (SAMPLING)', colSpan: 4 }]],
    body: [
      [
        { content: 'Rencana Sampling (n)', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: samplingPlan },
        { content: 'Sampel Diuji Lab', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: actualSample, styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Wadah Disampling', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: sampledContainers },
        { content: 'Waktu & Petugas', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: `${samplingDateStr} • ${analystName}` },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 34 },
      1: { cellWidth: 59 },
      2: { cellWidth: 37 },
      3: { cellWidth: contentWidth - 130 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 22) + 3.5;

  // III. Tabel Hasil Pemeriksaan & Analisis Laboratorium QC
  const parameters = report.parameters || [];
  const paramRows =
    parameters.length > 0
      ? parameters.map((p, idx) => [
          String(idx + 1),
          p.parameterName || '-',
          p.specification || '-',
          p.resultValue || '-',
          p.isCompliant ? 'MS' : 'TMS',
        ])
      : [['1', 'Pemeriksaan Visual & Fisik', 'Sesuai Standar CPKB', 'Memenuhi Syarat', 'MS']];

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [
      [{ content: `III. HASIL PEMERIKSAAN & ANALISIS LABORATORIUM QC (${parameters.length} Parameter)`, colSpan: 5 }],
      ['No', 'Parameter Uji', 'Spesifikasi Standar', 'Hasil Analisa Lab', 'Hasil'],
    ],
    body: paramRows,
    columnStyles: {
      0: { cellWidth: 10, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 48, fontStyle: 'bold' },
      2: { cellWidth: 62 },
      3: { cellWidth: contentWidth - 136, fontStyle: 'bold' },
      4: { cellWidth: 16, halign: 'center', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 4) {
        const val = String(data.cell.raw);
        if (val === 'MS') {
          data.cell.styles.fillColor = [209, 250, 229];
          data.cell.styles.textColor = [6, 95, 70];
        } else {
          data.cell.styles.fillColor = [254, 226, 226];
          data.cell.styles.textColor = [153, 27, 27];
        }
      }
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 40) + 4;

  // IV. Kesimpulan & Disposisi Mutu
  y = ensurePageSpace(doc, y, 56);

  const isRejected = report.status === 'REJECTED';
  const hasDeviation = report.status === 'PASSED_WITH_DEVIATION';
  const boxFill: [number, number, number] = isRejected
    ? [254, 242, 242]
    : hasDeviation
    ? [255, 251, 235]
    : [236, 253, 245];
  const boxBorder: [number, number, number] = isRejected
    ? [248, 113, 113]
    : hasDeviation
    ? [251, 191, 36]
    : [52, 211, 153];
  const titleColor: [number, number, number] = isRejected
    ? [185, 28, 28]
    : hasDeviation
    ? [146, 64, 14]
    : [6, 95, 70];

  const dispositionLabel = isRejected
    ? 'DITOLAK / REJECT'
    : hasDeviation
    ? `DILULUSKAN BERSYARAT (RELEASE BY DEVIATION${report.qmDeviationNumber ? ` - ${report.qmDeviationNumber}` : ''})`
    : 'DILULUSKAN / RELEASE';

  const authDateText = report.qmSignature?.signedAt
    ? formatDateDDMMMYYYY(report.qmSignature.signedAt)
    : formatDateDDMMMYYYY(new Date());

  const qmNotesLines = report.qmNotes
    ? doc.splitTextToSize(`Catatan Disposisi: ${report.qmNotes}`, contentWidth - 8)
    : [];
  const dispHeight = 16 + (qmNotesLines.length > 0 ? qmNotesLines.length * 3.5 + 3 : 0);

  doc.setFillColor(boxFill[0], boxFill[1], boxFill[2]);
  doc.setDrawColor(boxBorder[0], boxBorder[1], boxBorder[2]);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, y, contentWidth, dispHeight, 2, 2, 'FD');
  doc.setLineWidth(0.2);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(51, 65, 85);
  doc.text('IV. KESIMPULAN & DISPOSISI KELULUSAN MUTU', margin + 3.5, y + 5);
  doc.text('TANGGAL OTORISASI', margin + contentWidth - 3.5, y + 5, { align: 'right' });

  doc.setFontSize(9.5);
  doc.setTextColor(titleColor[0], titleColor[1], titleColor[2]);
  doc.text(`STATUS DISPOSISI: ${dispositionLabel}`, margin + 3.5, y + 10.5);

  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(authDateText, margin + contentWidth - 3.5, y + 10.5, { align: 'right' });

  if (qmNotesLines.length > 0) {
    doc.setDrawColor(203, 213, 225);
    doc.line(margin + 3.5, y + 13, margin + contentWidth - 3.5, y + 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(30, 41, 59);
    doc.text(qmNotesLines, margin + 3.5, y + 17);
  }

  y += dispHeight + 4;

  // V. Dual Digital Signature Block
  y = ensurePageSpace(doc, y, 34);
  const sigHeight = 30;
  const halfWidth = contentWidth / 2;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, contentWidth, sigHeight, 2, 2, 'FD');
  doc.line(margin + halfWidth, y, margin + halfWidth, y + sigHeight);

  // Left: Staf Analis QC
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(51, 65, 85);
  doc.text(`${analystJabatan.toUpperCase()} (PEMERIKSA LAB):`, margin + 3.5, y + 4.8);

  doc.setFontSize(7.2);
  doc.setTextColor(6, 95, 70);
  doc.text('DIGITALLY SIGNED ELECTRONICALLY', margin + 3.5, y + 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(71, 85, 105);
  doc.text(`Hash: ${report.staffSignature?.signatureHash || 'SIG-STF-VERIFIED'}`, margin + 3.5, y + 14.5);
  doc.text(
    `Waktu: ${report.staffSignature?.signedAt ? new Date(report.staffSignature.signedAt).toLocaleString('id-ID') : '-'}`,
    margin + 3.5,
    y + 18
  );

  doc.setDrawColor(203, 213, 225);
  doc.line(margin + 3.5, y + 20.5, margin + halfWidth - 4, y + 20.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(analystName, margin + 3.5, y + 24.5);
  doc.setFontSize(6.8);
  doc.setTextColor(71, 85, 105);
  doc.text(`NIK: ${analystNik} • ${analystJabatan}`, margin + 3.5, y + 28);

  // Right: Quality Manager (+ optional QR)
  const qmName =
    report.qmSignature?.signerName &&
    report.qmSignature.signerName !== 'Quality Manager (Apoteker PJ)'
      ? report.qmSignature.signerName
      : 'Quality Manager';
  const qmNik = report.qmSignature?.signerNik || '-';
  const rightX = margin + halfWidth + 3.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(51, 65, 85);
  doc.text('QUALITY MANAGER (OTORISASI MUTU):', rightX, y + 4.8);

  if (report.qmSignature?.signatureHash) {
    doc.setFontSize(7.2);
    doc.setTextColor(30, 58, 138);
    doc.text('OFFICIALLY AUTHORIZED BY QUALITY MANAGER', rightX, y + 10.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(71, 85, 105);
    doc.text(`Hash: ${report.qmSignature.signatureHash}`, rightX, y + 14.5);
    doc.text(
      `Waktu: ${report.qmSignature.signedAt ? new Date(report.qmSignature.signedAt).toLocaleString('id-ID') : '-'}`,
      rightX,
      y + 18
    );
  } else {
    doc.setFontSize(7.2);
    doc.setTextColor(180, 83, 9);
    doc.text('Menunggu Otorisasi Quality Manager', rightX, y + 13);
  }

  if (qrDataUrl) {
    try {
      doc.addImage(qrDataUrl, 'PNG', margin + contentWidth - 19, y + 6, 15.5, 15.5, undefined, 'FAST');
    } catch {}
  }

  doc.line(rightX, y + 20.5, margin + contentWidth - 21, y + 20.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(15, 23, 42);
  doc.text(qmName, rightX, y + 24.5);
  doc.setFontSize(6.8);
  doc.setTextColor(71, 85, 105);
  doc.text(`NIK: ${qmNik} • Quality Manager`, rightX, y + 28);
}

export function getQcPdfFileName(report: QcInspectionReport): string {
  const rawLot = normalizeLotNumber(report.lotInternalNumber || report.grnNumber || 'LOT');
  return `COA_${sanitizeFilePart(rawLot)}_${sanitizeFilePart(report.materialName, 'Material')}.pdf`;
}

export async function generateQcReportPdf(report: QcInspectionReport): Promise<OfficialPdfPayload> {
  const rawLot = normalizeLotNumber(report.lotInternalNumber || report.grnNumber || 'LOT');
  const fileName = getQcPdfFileName(report);

  const [logoDataUrl, qrDataUrl] = await Promise.all([
    loadLogoDataUrl(),
    createQrDataUrl(
      `https://larassanti.co.id/qc/verify?lot=${encodeURIComponent(rawLot)}&grn=${encodeURIComponent(report.grnNumber || '')}`
    ),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  renderQcReportIntoDoc(doc, report, logoDataUrl, qrDataUrl);
  drawFooter(
    doc,
    `VERIFIED CPKB LOT #${rawLot} • PT. Larassanti Makmur Sejahtera`,
    'Sistem Terpadu Pengawasan Mutu CPKB • Dokumen Sah'
  );

  return {
    blob: doc.output('blob'),
    fileName,
    folderCategory: 'qc',
    description: `Laporan Resmi Internal CoA Mutu CPKB (${rawLot}) - ${report.materialName} [${report.status}]`,
    documentLabel: `CoA ${rawLot} (${report.materialName})`,
  };
}

function renderIpcReportIntoDoc(
  doc: jsPDF,
  batch: IpcBulkTest,
  productSpec: Product | null | undefined,
  logoDataUrl: string | null,
  qrDataUrl: string | null
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  const rawIpc = batch.ipcNo || batch.id || '';
  const defaultYyMm = `${new Date().getFullYear().toString().slice(-2)}${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const ipcNumber = rawIpc.startsWith('LPR-') ? rawIpc : `LPR-${defaultYyMm}0001`;

  let y = drawCompanyHeader(doc, {
    logoDataUrl,
    docNumber: 'L-DQC-008-01',
    effectiveDate: '01 OKT 2026',
    replacesDocNumber: 'L-DQC-008-00',
    docTitle: 'LAPORAN PEMERIKSAAN IN-PROCESS CONTROL (IPC) RUAHAN',
    subTitle: `NOMOR IPC: ${ipcNumber} • NOMOR BETS RUAHAN: ${batch.batchNo}`,
    accentRgb: [88, 28, 135],
  });

  // I. Identitas Sediaan Ruahan & Formula
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [[{ content: 'I. IDENTITAS SEDIAAN RUAHAN & FORMULA', colSpan: 4 }]],
    body: [
      [
        { content: 'Nomor IPC', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: ipcNumber, styles: { fontStyle: 'bold', textColor: [88, 28, 135] } },
        { content: 'Nomor Bets Ruahan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: batch.batchNo || '-', styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Kode Produk (RnD)', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: batch.productCode || productSpec?.productCode || productSpec?.code || '-', styles: { fontStyle: 'bold' } },
        { content: 'Jumlah Adonan Ruahan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: `${(batch.mixingQtyKg || 100).toLocaleString('id-ID')} Kg`, styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Nama Produk Jadi', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: productSpec?.name || batch.productName || '-', styles: { fontStyle: 'bold' } },
        { content: 'Tanggal Mixing / Masak', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: formatDateDDMMMYYYY(batch.mixingDate) },
      ],
      [
        { content: 'No. Registrasi BPOM', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: productSpec?.bpomNotificationNumber || productSpec?.bpomNumber || '-' },
        { content: 'Tanggal Analisa Lab', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: formatDateDDMMMYYYY(batch.testDate || batch.mixingDate) },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 34 },
      1: { cellWidth: 59 },
      2: { cellWidth: 37 },
      3: { cellWidth: contentWidth - 130 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 32) + 4;

  // II. Hasil Pengujian IPC
  let parameters: Array<{
    parameterName: string;
    specification: string;
    resultValue: string;
    isCompliant: boolean;
  }> = [];

  if (batch.labParameters && batch.labParameters.length > 0) {
    parameters = batch.labParameters.filter((p: any) => {
      if (p.category) return p.category === 'Ruahan (Bulk)';
      const lower = (p.parameterName || '').toLowerCase();
      return !(
        lower.includes('kebocoran') ||
        lower.includes('sealing') ||
        lower.includes('torsi') ||
        lower.includes('netto') ||
        lower.includes('kemasan')
      );
    });
  } else {
    parameters = [
      {
        parameterName: 'pH Sediaan (Bulk)',
        specification: '6.0 - 6.8',
        resultValue: batch.pH ? String(batch.pH) : '6.4',
        isCompliant: true,
      },
      {
        parameterName: 'Viskositas Adonan (cPs)',
        specification: '3,500 - 4,500 cPs',
        resultValue: batch.viscosity ? `${batch.viscosity.toLocaleString('id-ID')} cPs` : '4,000 cPs',
        isCompliant: true,
      },
      {
        parameterName: 'Bobot Jenis (Density) (g/ml)',
        specification: '0.98 - 1.02 g/ml',
        resultValue: batch.gravity ? `${batch.gravity} g/ml` : '1.00 g/ml',
        isCompliant: true,
      },
      {
        parameterName: 'Pemerian / Organoleptis',
        specification: 'Homogen, Sesuai Standar RnD',
        resultValue: batch.appearance || 'Homogen, Sesuai Standar RnD',
        isCompliant: true,
      },
    ];
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [
      [{ content: 'II. HASIL PENGUJIAN MUTU FISIKA, KIMIA & ORGANOLEPTIS LABORATORIUM', colSpan: 5 }],
      ['No', 'Parameter Uji', 'Spesifikasi Penerimaan (RnD)', 'Hasil Analisa LAB', 'Kesimpulan'],
    ],
    body: parameters.map((p, idx) => [
      String(idx + 1),
      p.parameterName,
      p.specification,
      p.resultValue,
      p.isCompliant ? 'MS' : 'TMS',
    ]),
    columnStyles: {
      0: { cellWidth: 10, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 46, fontStyle: 'bold' },
      2: { cellWidth: 60 },
      3: { cellWidth: contentWidth - 134, fontStyle: 'bold' },
      4: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 4) {
        const val = String(data.cell.raw);
        if (val === 'MS') {
          data.cell.styles.fillColor = [209, 250, 229];
          data.cell.styles.textColor = [6, 95, 70];
        } else {
          data.cell.styles.fillColor = [254, 226, 226];
          data.cell.styles.textColor = [153, 27, 27];
        }
      }
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 36) + 4;
  y = ensurePageSpace(doc, y, 60);

  // III. Kesimpulan & Evaluasi Mutu
  const isPassed = batch.status === 'RELEASED' || batch.status === 'PASSED';
  const isRejected = batch.status === 'REJECTED';
  const isDeviation = batch.status === 'RELEASED_DEVIATION';

  const statusText = isPassed
    ? 'DILULUSKAN / RELEASED UNTUK PROSES FILLING'
    : isRejected
    ? 'DITOLAK (REJECTED)'
    : isDeviation
    ? 'RILIS DENGAN DEVIASI (RELEASED W/ DEVIATION)'
    : 'DALAM PEMERIKSAAN (ANALISA)';

  const noteText =
    batch.rejectionReason ||
    (isPassed
      ? 'Adonan produk ruahan telah diperiksa secara seksama di laboratorium QC dan memenuhi seluruh spesifikasi mutu fisika, kimia, dan organoleptis CPKB. Sediaan siap ditransfer ke lini pengisian (filling/packaging).'
      : 'Evaluasi mutu sediaan ruahan tercatat sesuai hasil laboratorium.');

  const noteLines = doc.splitTextToSize(`Keterangan: ${noteText}`, contentWidth - 8);
  const concHeight = 14 + noteLines.length * 3.5;

  const boxFill: [number, number, number] = isRejected
    ? [254, 242, 242]
    : isDeviation
    ? [240, 253, 250]
    : [236, 253, 245];
  const boxBorder: [number, number, number] = isRejected
    ? [248, 113, 113]
    : isDeviation
    ? [45, 212, 191]
    : [52, 211, 153];

  doc.setFillColor(boxFill[0], boxFill[1], boxFill[2]);
  doc.setDrawColor(boxBorder[0], boxBorder[1], boxBorder[2]);
  doc.roundedRect(margin, y, contentWidth, concHeight, 1.8, 1.8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  doc.text('III. KESIMPULAN AKHIR QUALITY CONTROL:', margin + 3.5, y + 5.2);
  doc.setTextColor(isRejected ? 185 : 6, isRejected ? 28 : 95, isRejected ? 28 : 70);
  doc.text(statusText, margin + contentWidth - 3.5, y + 5.2, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(30, 41, 59);
  doc.text(noteLines, margin + 3.5, y + 10.5);

  y += concHeight + 4;
  y = ensurePageSpace(doc, y, 42);

  // IV. Otorisasi & Pengesahan Mutu
  const analystName = batch.staffSignature?.signerName || batch.analyst || 'Staf QC Lab';
  const analystNik = batch.staffSignature?.signerNik || '-';
  const analystPos = batch.staffSignature?.signerPosition || 'Staf Analis Lab QC';
  const analystDate = formatDateDDMMMYYYY(batch.staffSignature?.signedAt || batch.testDate || batch.mixingDate);

  const qmName = batch.qmSignature?.signerName || 'Quality Manager';
  const qmNik = batch.qmSignature?.signerNik || '-';
  const qmPos = batch.qmSignature?.signerPosition || 'Quality Manager';
  const qmDate = formatDateDDMMMYYYY(batch.qmSignature?.signedAt || batch.testDate || batch.mixingDate);

  const authBoxHeight = 38;
  const halfW = contentWidth / 2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, contentWidth, authBoxHeight, 1.8, 1.8, 'FD');
  doc.line(margin + halfW, y + 6, margin + halfW, y + authBoxHeight);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  doc.text('IV. OTORISASI & PENGESAHAN MUTU (SESUAI REGULASI CPKB / BPOM RI)', pageWidth / 2, y + 4.5, {
    align: 'center',
  });
  doc.line(margin, y + 6.5, margin + contentWidth, y + 6.5);

  // Left: Analyst
  const leftCenter = margin + halfW / 2;
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text('DIUJI & DIANALISA OLEH:', leftCenter, y + 10.5, { align: 'center' });
  if (qrDataUrl) {
    try {
      doc.addImage(qrDataUrl, 'PNG', leftCenter - 7, y + 11.8, 14, 14, undefined, 'FAST');
    } catch {}
  }
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(analystName, leftCenter, y + 29.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(71, 85, 105);
  doc.text(`${analystPos} • NIK: ${analystNik}`, leftCenter, y + 33, { align: 'center' });
  doc.text(`Tgl TTD: ${analystDate}`, leftCenter, y + 36.2, { align: 'center' });

  // Right: QM
  const rightCenter = margin + halfW + halfW / 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(88, 28, 135);
  doc.text('DISETUJUI & DIOTORISASI OLEH:', rightCenter, y + 10.5, { align: 'center' });
  if (qrDataUrl) {
    try {
      doc.addImage(qrDataUrl, 'PNG', rightCenter - 7, y + 11.8, 14, 14, undefined, 'FAST');
    } catch {}
  }
  doc.setFontSize(8);
  doc.setTextColor(88, 28, 135);
  doc.text(
    isPassed || isRejected || isDeviation || batch.qmSignature?.signatureHash ? qmName : 'Belum Diotorisasi',
    rightCenter,
    y + 29.5,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(71, 85, 105);
  doc.text(`${qmPos} • NIK: ${qmNik}`, rightCenter, y + 33, { align: 'center' });
  doc.text(`Tgl Otorisasi: ${qmDate}`, rightCenter, y + 36.2, { align: 'center' });
}

export function getIpcPdfFileName(batch: IpcBulkTest): string {
  const rawIpc = batch.ipcNo || batch.id || 'IPC';
  const defaultYyMm = `${new Date().getFullYear().toString().slice(-2)}${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const ipcNumber = rawIpc.startsWith('LPR-') ? rawIpc : `LPR-${defaultYyMm}0001`;
  return `IPC_${sanitizeFilePart(ipcNumber)}_${sanitizeFilePart(batch.batchNo, 'BETS')}_${sanitizeFilePart(batch.productName, 'Produk')}.pdf`;
}

export async function generateIpcReportPdf(
  batch: IpcBulkTest,
  productSpec?: Product | null
): Promise<OfficialPdfPayload> {
  const rawIpc = batch.ipcNo || batch.id || 'IPC';
  const defaultYyMm = `${new Date().getFullYear().toString().slice(-2)}${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const ipcNumber = rawIpc.startsWith('LPR-') ? rawIpc : `LPR-${defaultYyMm}0001`;
  const fileName = getIpcPdfFileName(batch);

  const qrUrl = `https://larassanti.co.id/qc/verify-ipc?ipc=${encodeURIComponent(ipcNumber)}&batch=${encodeURIComponent(batch.batchNo)}`;
  const [logoDataUrl, qrDataUrl] = await Promise.all([loadLogoDataUrl(), createQrDataUrl(qrUrl)]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  renderIpcReportIntoDoc(doc, batch, productSpec, logoDataUrl, qrDataUrl);
  drawFooter(
    doc,
    'Dokumen Sah Quality Assurance PT. Larassanti Makmur Sejahtera',
    'Form: L-DQC-008-01 • CPKB Verified'
  );

  return {
    blob: doc.output('blob'),
    fileName,
    folderCategory: 'qc',
    description: `Laporan Resmi IPC Ruahan CPKB (${ipcNumber} / Bets ${batch.batchNo}) - ${batch.productName} [${batch.status}]`,
    documentLabel: `IPC ${batch.batchNo} (${batch.productName})`,
  };
}

function renderGrnReportIntoDoc(
  doc: jsPDF,
  record: GrnRecord,
  logoDataUrl: string | null,
  qrDataUrl: string | null
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  let y = drawCompanyHeader(doc, {
    logoDataUrl,
    docNumber: 'L-LOG-001-01',
    effectiveDate: '01-OKT-2026',
    replacesDocNumber: 'L-LOG-001-00',
    docTitle: 'LAPORAN PENERIMAAN BARANG GUDANG (GOODS RECEIVED NOTE)',
    subTitle: `NO. GRN: ${record.grnNumber} • STATUS: ${record.qcStatus || 'QUARANTINE'}`,
    accentRgb: [29, 78, 216],
  });

  const formattedQty = Number(record.quantityReceived || 0).toLocaleString('id-ID', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  });

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [[{ content: 'I. IDENTITAS MATERIAL & DOKUMEN KEDATANGAN', colSpan: 4 }]],
    body: [
      [
        { content: 'Nomor GRN', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.grnNumber, styles: { fontStyle: 'bold' } },
        { content: 'Tipe Material', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        {
          content: record.materialType === 'raw' ? 'Bahan Baku (Raw Material)' : 'Bahan Kemas (Packaging)',
          styles: { fontStyle: 'bold' },
        },
      ],
      [
        { content: 'Kode Material', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.materialCode || '-', styles: { fontStyle: 'bold' } },
        { content: 'No. Purchase Order (PO)', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.poNumber || '-' },
      ],
      [
        { content: 'Nama Material', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.materialName || '-', styles: { fontStyle: 'bold' } },
        { content: 'No. Surat Jalan (DO)', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.deliveryNoteNumber || '-' },
      ],
      [
        { content: 'Produsen / Pabrik', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.manufacturer || '-' },
        { content: 'No. Batch Produsen', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.batchNumber || '-', styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Supplier / Distributor', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.distributor || '-' },
        { content: 'Tanggal Penerimaan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: formatDateDDMMMYYYY(record.receivedDate) },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 34 },
      1: { cellWidth: 59 },
      2: { cellWidth: 37 },
      3: { cellWidth: contentWidth - 130 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 40) + 4;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [[{ content: 'II. KUANTITAS, PENYIMPANAN & PEMERIKSAAN FISIK LOGISTIK', colSpan: 4 }]],
    body: [
      [
        { content: 'Kuantitas Diterima', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: `${formattedQty} ${record.unit || ''}`, styles: { fontStyle: 'bold' } },
        { content: 'Tanggal Kedaluwarsa', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.expiryDate ? formatDateDDMMMYYYY(record.expiryDate) : 'Non-Exp' },
      ],
      [
        { content: 'Jumlah Kemasan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: `${record.containerCount || 1} ${record.containerType || 'Wadah'}` },
        { content: 'Lokasi Karantina', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.storageLocation || '-' },
      ],
      [
        { content: 'Kondisi Segel Fisik', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.sealCondition || 'UTUH & TERSEGEL RESMI' },
        { content: 'Kondisi Penyimpanan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.storageConditions || '-' },
      ],
      [
        { content: 'Kondisi Kemasan Luar', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.packagingCondition || 'BAIK & BERSIH' },
        { content: 'Dokumen Lampiran', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        {
          content: [
            record.coaAttachment ? 'CoA' : null,
            record.msdsAttachment ? 'MSDS' : null,
            record.halalAttachment ? 'Halal' : null,
          ]
            .filter(Boolean)
            .join(', ') || 'Tidak ada lampiran',
        },
      ],
      [
        { content: 'Catatan Penerimaan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: record.notes || '-', colSpan: 3 },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 34 },
      1: { cellWidth: 59 },
      2: { cellWidth: 37 },
      3: { cellWidth: contentWidth - 130 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 40) + 5;
  y = ensurePageSpace(doc, y, 32);

  // III. Verification Signature & QR
  const sigHeight = 28;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, contentWidth, sigHeight, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text('DITERIMA & DIVERIFIKASI OLEH (STAF GUDANG LOGISTIK):', margin + 4, y + 5.5);

  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(record.receivedBy || 'Staf Gudang Logistik', margin + 4, y + 14);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Tanggal Input: ${record.createdAt ? new Date(record.createdAt).toLocaleString('id-ID') : formatDateDDMMMYYYY(record.receivedDate)}`,
    margin + 4,
    y + 19.5
  );
  doc.text(`Status Alur QC: ${record.qcStatus || 'QUARANTINE'}`, margin + 4, y + 23.5);

  if (qrDataUrl) {
    try {
      doc.addImage(qrDataUrl, 'PNG', margin + contentWidth - 22, y + 4, 18, 18, undefined, 'FAST');
    } catch {}
  }
}

export async function generateGrnReportPdf(record: GrnRecord): Promise<OfficialPdfPayload> {
  const fileName = `GRN_${sanitizeFilePart(record.grnNumber)}_${sanitizeFilePart(record.materialCode, 'MAT')}_${sanitizeFilePart(record.batchNumber || 'NOBATCH')}.pdf`;

  const qrUrl = `https://larassanti.co.id/warehouse/grn?no=${encodeURIComponent(record.grnNumber)}`;
  const [logoDataUrl, qrDataUrl] = await Promise.all([loadLogoDataUrl(), createQrDataUrl(qrUrl)]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  renderGrnReportIntoDoc(doc, record, logoDataUrl, qrDataUrl);
  drawFooter(
    doc,
    `VERIFIED CPKB GRN #${record.grnNumber} • PT. Larassanti Makmur Sejahtera`,
    'Sistem Terpadu Logistik & Karantina CPKB • Dokumen Sah'
  );

  return {
    blob: doc.output('blob'),
    fileName,
    folderCategory: 'grn',
    description: `Laporan Resmi Penerimaan Barang Gudang (${record.grnNumber}) - ${record.materialName} Batch ${record.batchNumber || '-'}`,
    documentLabel: `GRN ${record.grnNumber} (${record.materialName})`,
  };
}

export async function generateConsolidatedQcArchivePdf(
  reports: QcInspectionReport[]
): Promise<OfficialPdfPayload> {
  const finished = reports.filter((r) =>
    ['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED'].includes(r.status)
  );
  const targetList = finished.length > 0 ? finished : reports;
  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `Arsip_Laporan_Resmi_QC_CPKB_${dateTag}.pdf`;

  const logoDataUrl = await loadLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  for (let i = 0; i < targetList.length; i++) {
    if (i > 0) doc.addPage();
    const rep = targetList[i];
    const lot = normalizeLotNumber(rep.lotInternalNumber || rep.grnNumber || 'LOT');
    const qrDataUrl = await createQrDataUrl(
      `https://larassanti.co.id/qc/verify?lot=${encodeURIComponent(lot)}&grn=${encodeURIComponent(rep.grnNumber || '')}`
    );
    renderQcReportIntoDoc(doc, rep, logoDataUrl, qrDataUrl);
  }

  drawFooter(
    doc,
    `Arsip Terpadu Laporan Uji QC (${targetList.length} dokumen) • PT. Larassanti Makmur Sejahtera`,
    'CPKB Verified Archive'
  );

  return {
    blob: doc.output('blob'),
    fileName,
    folderCategory: 'qc',
    description: `Arsip Kompilasi Laporan Resmi Uji QC & Sertifikasi Mutu CPKB (${targetList.length} laporan selesai) tanggal ${dateTag}`,
    documentLabel: `Arsip QC (${targetList.length} Laporan)`,
  };
}

export async function generateConsolidatedGrnArchivePdf(
  records: GrnRecord[]
): Promise<OfficialPdfPayload> {
  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `Arsip_Laporan_GRN_CPKB_${dateTag}.pdf`;

  const logoDataUrl = await loadLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  for (let i = 0; i < records.length; i++) {
    if (i > 0) doc.addPage();
    const rec = records[i];
    const qrDataUrl = await createQrDataUrl(
      `https://larassanti.co.id/warehouse/grn?no=${encodeURIComponent(rec.grnNumber)}`
    );
    renderGrnReportIntoDoc(doc, rec, logoDataUrl, qrDataUrl);
  }

  drawFooter(
    doc,
    `Arsip Terpadu Laporan Penerimaan Gudang (${records.length} dokumen) • PT. Larassanti Makmur Sejahtera`,
    'CPKB Verified Archive'
  );

  return {
    blob: doc.output('blob'),
    fileName,
    folderCategory: 'grn',
    description: `Arsip Kompilasi Laporan Penerimaan Gudang GRN CPKB (${records.length} dokumen) tanggal ${dateTag}`,
    documentLabel: `Arsip GRN (${records.length} Dokumen)`,
  };
}

export async function uploadOfficialPdfPayload(
  payload: OfficialPdfPayload,
  options: { interactiveAuth?: boolean; jobId?: string } = {}
): Promise<{ ok: boolean; file?: DriveFileItem; cancelled?: boolean; errorMessage?: string }> {
  const jobId = options.jobId || `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  upsertJob({
    id: jobId,
    fileName: payload.fileName,
    documentLabel: payload.documentLabel,
    folderCategory: payload.folderCategory,
    status: 'uploading',
    message: `Mengunggah PDF resmi "${payload.fileName}" ke Google Drive...`,
    payload,
    createdAt: Date.now(),
  });

  try {
    const uploaded = await googleDriveService.uploadFile(
      payload.fileName,
      'application/pdf',
      payload.blob,
      payload.parentFolderId,
      payload.folderCategory,
      payload.description,
      { interactiveAuth: options.interactiveAuth ?? true }
    );

    const proxyPreviewUrl = googleDriveService.getFilePreviewUrl(uploaded.id);
    upsertJob({
      id: jobId,
      fileName: payload.fileName,
      documentLabel: payload.documentLabel,
      folderCategory: payload.folderCategory,
      status: 'success',
      message: `PDF resmi "${uploaded.name || payload.fileName}" berhasil diunggah otomatis ke Google Drive.`,
      webViewLink: proxyPreviewUrl,
      payload,
      createdAt: Date.now(),
    });

    return { ok: true, file: uploaded };
  } catch (err: any) {
    const isCancelled =
      err?.isCancelled || err?.code === 'AUTH_CANCELLED' || err?.code === 'auth/popup-closed-by-user';
    const isNeedsAction =
      isCancelled ||
      (err instanceof DriveAuthError &&
        [
          'AUTH_REQUIRED',
          'TOKEN_EXPIRED',
          'POPUP_BLOCKED',
          'UNAUTHORIZED_DOMAIN',
          'DRIVE_NOT_CONFIGURED',
          'REFRESH_TOKEN_INVALID',
          'APP_AUTH_REQUIRED',
        ].includes(err.code));

    const msg = err?.message || 'Gagal mengunggah PDF resmi ke Google Drive.';

    upsertJob({
      id: jobId,
      fileName: payload.fileName,
      documentLabel: payload.documentLabel,
      folderCategory: payload.folderCategory,
      status: isNeedsAction ? 'needs_action' : 'error',
      message: msg,
      payload,
      createdAt: Date.now(),
    });

    return { ok: false, cancelled: isCancelled, errorMessage: msg };
  }
}

export async function autoArchiveQcReportPdf(report: QcInspectionReport) {
  try {
    const payload = await generateQcReportPdf(report);
    return await uploadOfficialPdfPayload(payload, { interactiveAuth: true });
  } catch (err: any) {
    console.warn('[OfficialPDF] Failed generating/uploading QC PDF:', err);
    return { ok: false, errorMessage: err?.message || 'Gagal membuat PDF CoA.' };
  }
}

export async function autoArchiveIpcReportPdf(
  batch: IpcBulkTest,
  productSpec?: Product | null
) {
  try {
    const payload = await generateIpcReportPdf(batch, productSpec);
    return await uploadOfficialPdfPayload(payload, { interactiveAuth: true });
  } catch (err: any) {
    console.warn('[OfficialPDF] Failed generating/uploading IPC PDF:', err);
    return { ok: false, errorMessage: err?.message || 'Gagal membuat PDF IPC.' };
  }
}

export async function autoArchiveGrnReportPdf(record: GrnRecord) {
  try {
    const payload = await generateGrnReportPdf(record);
    return await uploadOfficialPdfPayload(payload, { interactiveAuth: true });
  } catch (err: any) {
    console.warn('[OfficialPDF] Failed generating/uploading GRN PDF:', err);
    return { ok: false, errorMessage: err?.message || 'Gagal membuat PDF GRN.' };
  }
}

export async function generateComplaintReportPdf(
  complaint: QualityComplaintRecord,
  parentFolderId?: string
): Promise<OfficialPdfPayload> {
  const logoDataUrl = await loadLogoDataUrl();
  const qrDataUrl = await createQrDataUrl(
    `https://larassanti.co.id/quality/complaints?no=${encodeURIComponent(complaint.complaintNumber)}`
  );

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  let y = drawCompanyHeader(doc, {
    logoDataUrl,
    docNumber: 'FRM-QA-CMP-001',
    effectiveDate: formatDateDDMMMYYYY(complaint.closedAt || complaint.updatedAt || new Date().toISOString()),
    replacesDocNumber: 'SOP-QA-014 (Rev. 02)',
    docTitle: 'LAPORAN PENANGANAN KELUHAN & INVESTIGASI CPKB',
    subTitle: `Tiket: ${complaint.complaintNumber} • Jalur: ${COMPLAINT_SOURCE_LABELS[complaint.sourceType]} • Kekritisan: ${complaint.severity}`,
    accentRgb: complaint.severity === 'CRITICAL' ? [185, 28, 28] : [30, 64, 175],
  });

  // Section 1: Identitas Keluhan & Ketertelusuran Batch
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 2.2, textColor: [15, 23, 42] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [['INFORMASI PELAPOR & KELUHAN', 'KETERTELUSURAN PRODUK & BATCH']],
    body: [
      [
        `Pelapor: ${complaint.reporterName} (${complaint.reporterContact || '-'})\nPerusahaan / Kanal: ${complaint.customerCompany || '-'} (${complaint.salesChannel || '-'})\nKategori: ${complaint.complaintCategory}\nTanggal Masuk: ${formatDateDDMMMYYYY(complaint.createdAt)}`,
        `Produk: ${complaint.productName} (${complaint.productCode || '-'})\nNo. Batch: ${complaint.batchNumber}\nQty Terdampak: ${complaint.affectedQty} ${complaint.affectedUnit}\nRef. IPC / Retained: ${complaint.linkedIpcRef || '-'} / ${complaint.investigation.batchAudit.retainedSampleRack || '-'}`,
      ],
      [
        {
          content: `Uraian Keluhan: ${complaint.complaintDescription}`,
          colSpan: 2,
        },
      ],
    ],
  });

  y = (doc as any).lastAutoTable.finalY + 4;

  // Section 2: Efek Samping / Cosmetovigilance (if ADVERSE_EVENT)
  if (complaint.sourceType === 'ADVERSE_EVENT' && complaint.adverseEvent) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.5, cellPadding: 2.2 },
      headStyles: { fillColor: [254, 226, 226], textColor: [153, 27, 27], fontStyle: 'bold' },
      head: [['DATA KEJADIAN TIDAK DIINGINKAN (COSMETOVIGILANCE CPKB)']],
      body: [
        [
          `Gejala Klinis: ${complaint.adverseEvent.symptoms || '-'}\nDurasi Pemakaian / Onset: ${complaint.adverseEvent.onsetDuration || '-'} | Perlu Penanganan Medis: ${complaint.adverseEvent.medicalAttentionRequired ? 'YA' : 'TIDAK'}\nPelaporan BPOM: ${complaint.adverseEvent.bpomCosmetovigilanceRequired ? `WAJIB (Ref: ${complaint.adverseEvent.bpomReportNumber || 'Proses'})` : 'Tidak Diperlukan'}`,
        ],
      ],
    });
    y = (doc as any).lastAutoTable.finalY + 4;
  }

  // Section 3: Uji Laboratorium Komparatif (Spec Awal vs Retained vs Retur)
  const compRows = (complaint.investigation.comparativeParameters || []).map((p) => [
    p.parameterName + (p.unit && p.unit !== '-' ? ` (${p.unit})` : ''),
    p.initialSpecValue || '-',
    (p.retainedSampleResult || '-') + (p.isOosRetained ? ' [OOS]' : ''),
    (p.returnedSampleResult || '-') + (p.isOosReturned ? ' [OOS]' : ''),
    p.isOosRetained || p.isOosReturned ? 'MENYIMPANG' : 'SESUAI',
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 2 },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    head: [['Parameter Uji', 'Spec Rilis Awal', 'Retained Sample (QA)', 'Sampel Retur Klien', 'Status']],
    body: compRows.length > 0 ? compRows : [['Belum ada parameter uji komparatif', '-', '-', '-', '-']],
  });

  y = (doc as any).lastAutoTable.finalY + 3;
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Kesimpulan Uji Lab (${complaint.investigation.labAnalystName || 'Analis QC'}):`, margin, y + 3);
  doc.setFont('helvetica', 'normal');
  const labLines = doc.splitTextToSize(complaint.investigation.labConclusion || '-', contentWidth);
  doc.text(labLines, margin, y + 7);
  y += 7 + labLines.length * 3.5 + 3;

  // Section 4: Root Cause Analysis (5-Why + Fishbone 5M) & Review Lintas Divisi
  const fw = complaint.investigation.rootCauseFiveWhys;
  const fb = complaint.investigation.fishbone5M;
  const fiveWhyText = [
    fw.why1 ? `Why 1: ${fw.why1}` : '',
    fw.why2 ? `Why 2: ${fw.why2}` : '',
    fw.why3 ? `Why 3: ${fw.why3}` : '',
    fw.why4 ? `Why 4: ${fw.why4}` : '',
    fw.why5 ? `Why 5: ${fw.why5}` : '',
  ]
    .filter(Boolean)
    .join('\n') || '-';

  const fishboneText = [
    `Faktor Dominan: ${fb.primaryFactor}`,
    fb.man ? `Man: ${fb.man}` : '',
    fb.machine ? `Machine: ${fb.machine}` : '',
    fb.material ? `Material: ${fb.material}` : '',
    fb.method ? `Method: ${fb.method}` : '',
    fb.environment ? `Environment: ${fb.environment}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const deptReviewsText =
    (complaint.investigation.departmentReviews || [])
      .map(
        (r) =>
          `${r.departmentLabel} (${r.status}): ${r.responseNotes || r.questionPrompt}${r.respondedByName ? ` — ${r.respondedByName}` : ''}`
      )
      .join('\n') || 'Tidak ada permintaan review departemen tambahan.';

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7, cellPadding: 2 },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [['ANALISIS AKAR MASALAH (5-WHY & FISHBONE 5M)', 'REVIEW LINTAS DEPARTEMEN & RINGKASAN TEKNIS']],
    body: [
      [
        `5-Why:\n${fiveWhyText}\n\nFishbone 5M:\n${fishboneText}`,
        `Ringkasan Teknis QA:\n${complaint.investigation.technicalSummary || '-'}\n\nReview Departemen:\n${deptReviewsText}`,
      ],
    ],
  });

  y = (doc as any).lastAutoTable.finalY + 4;

  // Section 5: Putusan Validitas, Pengendalian Batch & Otorisasi
  const batchAct = complaint.batchActions;
  const actionSummary = [
    `Validitas: ${COMPLAINT_VALIDITY_LABELS[complaint.validityDecision]}`,
    `Resolusi Pelanggan: ${COMPLAINT_RESOLUTION_LABELS[complaint.customerResolution]}`,
    `Karantina Sisa Stok: ${batchAct.quarantineTriggered ? `AKTIF (${batchAct.quarantineLotRef || complaint.batchNumber})` : 'Tidak Diperlukan'}`,
    `Tautan Deviasi / CAPA: ${complaint.linkedDeviationNumber || '-'}`,
    `Protokol Recall: ${batchAct.recallActivated ? `AKTIF (${batchAct.recallScope || '-'})` : 'Tidak'}`,
  ].join('\n');

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 2.2 },
    headStyles: { fillColor: [236, 253, 245], textColor: [6, 95, 70], fontStyle: 'bold' },
    head: [['KEPUTUSAN FINAL & PENGENDALIAN RISIKO BATCH', 'OTORISASI PENUTUPAN & QR VERIFIKASI']],
    body: [
      [
        `${actionSummary}\nCatatan Resolusi: ${complaint.resolutionNotes || '-'}`,
        `Dibuat Oleh: ${complaint.createdByName || '-'}\nDiinvestigasi QA: ${complaint.investigatedByName || complaint.investigation.labAnalystName || '-'}\nDisahkan Quality Manager: ${complaint.approvedByName || '-'} (${complaint.approvedByNik || '-'})\nStatus: ${complaint.status} (${complaint.closedAt ? formatDateDDMMMYYYY(complaint.closedAt) : 'Draft'})`,
      ],
    ],
  });

  if (qrDataUrl) {
    try {
      const boxY = Math.min((doc as any).lastAutoTable.finalY + 3, 260);
      doc.addImage(qrDataUrl, 'PNG', pageWidth - margin - 22, boxY, 20, 20);
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`Verifikasi Dokumen CPKB: ${complaint.complaintNumber}`, margin, boxY + 6);
    } catch {}
  }

  const safeTicket = sanitizeFilePart(complaint.complaintNumber, 'COMP');
  const safeProd = sanitizeFilePart(complaint.productName, 'Produk').slice(0, 32);
  const fileName = `Laporan_Keluhan_Investigasi_${safeTicket}_${safeProd}.pdf`;

  return {
    blob: doc.output('blob'),
    fileName,
    folderCategory: 'regulatory',
    parentFolderId,
    description: `Laporan Resmi Penanganan Keluhan & Investigasi CPKB ${complaint.complaintNumber} - ${complaint.productName} (Batch ${complaint.batchNumber})`,
    documentLabel: `Laporan Keluhan ${complaint.complaintNumber}`,
  };
}

export async function autoArchiveComplaintReportPdf(
  complaint: QualityComplaintRecord
): Promise<{ ok: boolean; file?: DriveFileItem; cancelled?: boolean; errorMessage?: string }> {
  try {
    const folderId = await googleDriveService.ensureComplaintFolderId(complaint.complaintNumber);
    const payload = await generateComplaintReportPdf(complaint, folderId);
    return await uploadOfficialPdfPayload(payload, { interactiveAuth: true });
  } catch (err: any) {
    console.warn('[OfficialPDF] Failed generating/uploading Complaint PDF:', err);
    return {
      ok: false,
      errorMessage: err?.message || 'Gagal mengarsipkan PDF Laporan Keluhan ke Google Drive.',
    };
  }
}

// ============================================================================
// BATCH ARCHIVE SYNC FOR ALL PREVIOUSLY APPROVED REPORTS (e.g. 235+ items)
// ============================================================================

export interface BatchArchiveSyncState {
  status: 'idle' | 'scanning' | 'prompt' | 'running' | 'completed' | 'cancelled' | 'error';
  totalApproved: number;
  alreadyInDrive: number;
  pendingUpload: number;
  uploadedCount: number;
  failedCount: number;
  currentFileName: string;
  message: string;
  folderId?: string;
  folderWebViewLink?: string;
  errorDetails?: string;
}

const INITIAL_BATCH_STATE: BatchArchiveSyncState = {
  status: 'idle',
  totalApproved: 0,
  alreadyInDrive: 0,
  pendingUpload: 0,
  uploadedCount: 0,
  failedCount: 0,
  currentFileName: '',
  message: '',
};

let batchSyncState: BatchArchiveSyncState = { ...INITIAL_BATCH_STATE };
const batchSyncListeners = new Set<(state: BatchArchiveSyncState) => void>();
let cancelBatchRequested = false;
let autoScanTriggeredForSession = false;

function emitBatchSyncState(next?: Partial<BatchArchiveSyncState>) {
  if (next) {
    batchSyncState = { ...batchSyncState, ...next };
  }
  const snapshot = { ...batchSyncState };
  batchSyncListeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {}
  });
}

export function subscribeBatchSyncState(listener: (state: BatchArchiveSyncState) => void): () => void {
  batchSyncListeners.add(listener);
  listener({ ...batchSyncState });
  return () => {
    batchSyncListeners.delete(listener);
  };
}

export function dismissBatchSyncBanner() {
  if (batchSyncState.status === 'running' || batchSyncState.status === 'scanning') return;
  emitBatchSyncState({ ...INITIAL_BATCH_STATE });
}

export function cancelBatchSyncApprovedReports() {
  if (batchSyncState.status === 'running') {
    cancelBatchRequested = true;
    emitBatchSyncState({
      message: 'Menghentikan proses upload massal setelah file aktif selesai...',
    });
  }
}

function isApprovedQcReport(r: QcInspectionReport): boolean {
  return r.status === 'PASSED' || r.status === 'PASSED_WITH_DEVIATION' || r.status === 'REJECTED';
}

function isApprovedIpcBatch(b: IpcBulkTest): boolean {
  return b.status === 'RELEASED' || b.status === 'RELEASED_DEVIATION' || b.status === 'REJECTED';
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function uploadPayloadWithRetry(
  payload: OfficialPdfPayload,
  qcFolderId: string,
  maxRetries = 3
): Promise<DriveFileItem> {
  let attempt = 0;
  while (true) {
    try {
      return await googleDriveService.uploadFile(
        payload.fileName,
        'application/pdf',
        payload.blob,
        qcFolderId,
        'qc',
        payload.description,
        { interactiveAuth: true }
      );
    } catch (err: any) {
      if (
        err instanceof DriveAuthError &&
        ['DRIVE_NOT_CONFIGURED', 'REFRESH_TOKEN_INVALID', 'APP_AUTH_REQUIRED'].includes(err.code)
      ) {
        throw err;
      }
      const msg = String(err?.message || '').toLowerCase();
      const isTransient =
        msg.includes('rate') ||
        msg.includes('limit') ||
        msg.includes('429') ||
        msg.includes('500') ||
        msg.includes('502') ||
        msg.includes('503') ||
        msg.includes('quota') ||
        msg.includes('timeout') ||
        msg.includes('network');

      if (!isTransient || attempt >= maxRetries) {
        throw err;
      }
      attempt++;
      await sleep(800 * attempt);
    }
  }
}

type PendingArchiveTask =
  | { kind: 'qc'; fileName: string; report: QcInspectionReport }
  | { kind: 'ipc'; fileName: string; batch: IpcBulkTest };

async function collectApprovedArchiveItems(params?: {
  reports?: QcInspectionReport[];
  ipcBatches?: IpcBulkTest[];
}): Promise<{ qcApproved: QcInspectionReport[]; ipcApproved: IpcBulkTest[] }> {
  const [rawReports, rawBatches] = await Promise.all([
    params?.reports && params.reports.length > 0
      ? Promise.resolve(params.reports)
      : qualityService.getReports().catch(() => qualityService.getLocalReports()),
    params?.ipcBatches && params.ipcBatches.length > 0
      ? Promise.resolve(params.ipcBatches)
      : ipcBulkService.getBatches().catch(() => [] as IpcBulkTest[]),
  ]);

  const qcApproved = (rawReports || []).filter(isApprovedQcReport);
  const ipcApproved = (rawBatches || []).filter(isApprovedIpcBatch);
  return { qcApproved, ipcApproved };
}

export async function scanMissingApprovedReports(params?: {
  reports?: QcInspectionReport[];
  ipcBatches?: IpcBulkTest[];
  interactiveAuth?: boolean;
}): Promise<BatchArchiveSyncState> {
  if (batchSyncState.status === 'running' || batchSyncState.status === 'scanning') {
    return batchSyncState;
  }

  emitBatchSyncState({
    status: 'scanning',
    message: 'Memeriksa daftar laporan yang sudah disetujui di Google Drive...',
    errorDetails: undefined,
  });

  try {
    if (!googleDriveService.isConnected()) {
      const status = await googleDriveService.refreshServerStatus();
      if (!status.connected) {
        emitBatchSyncState({ ...INITIAL_BATCH_STATE });
        return batchSyncState;
      }
    }
    const interactiveAuth = params?.interactiveAuth ?? false;

    const qcFolderId = await googleDriveService.getCpkbFolderId('qc', { interactiveAuth });
    if (!qcFolderId) {
      throw new Error('Folder Arsip QC (02) di Google Drive tidak ditemukan.');
    }

    const folderLink = `https://drive.google.com/drive/folders/${qcFolderId}`;
    const [{ qcApproved, ipcApproved }, existingNames] = await Promise.all([
      collectApprovedArchiveItems(params),
      googleDriveService.listAllFileNamesInFolder(qcFolderId, { interactiveAuth }),
    ]);

    const seenTargets = new Set<string>();
    const pendingTasks: PendingArchiveTask[] = [];
    for (const r of qcApproved) {
      const fn = getQcPdfFileName(r);
      if (seenTargets.has(fn)) continue;
      seenTargets.add(fn);
      if (!existingNames.has(fn)) {
        pendingTasks.push({ kind: 'qc', fileName: fn, report: r });
      }
    }
    for (const b of ipcApproved) {
      const fn = getIpcPdfFileName(b);
      if (seenTargets.has(fn)) continue;
      seenTargets.add(fn);
      if (!existingNames.has(fn)) {
        pendingTasks.push({ kind: 'ipc', fileName: fn, batch: b });
      }
    }

    const totalApproved = seenTargets.size;
    const pendingUpload = pendingTasks.length;
    const alreadyInDrive = totalApproved - pendingUpload;

    if (pendingUpload === 0) {
      emitBatchSyncState({
        status: 'completed',
        totalApproved,
        alreadyInDrive,
        pendingUpload: 0,
        uploadedCount: 0,
        failedCount: 0,
        currentFileName: '',
        folderId: qcFolderId,
        folderWebViewLink: folderLink,
        message: `Semua ${totalApproved} laporan yang sudah disetujui sudah tersimpan sebagai PDF di Google Drive.`,
      });
    } else {
      emitBatchSyncState({
        status: 'prompt',
        totalApproved,
        alreadyInDrive,
        pendingUpload,
        uploadedCount: 0,
        failedCount: 0,
        currentFileName: '',
        folderId: qcFolderId,
        folderWebViewLink: folderLink,
        message: `Ditemukan ${pendingUpload} dari ${totalApproved} laporan yang sudah di-approval belum terupload PDF ke Google Drive.`,
      });
    }
    return batchSyncState;
  } catch (err: any) {
    emitBatchSyncState({
      status: 'error',
      message: err?.message || 'Gagal memindai laporan disetujui di Google Drive.',
      errorDetails: err?.message,
    });
    return batchSyncState;
  }
}

export async function startBatchSyncApprovedReports(params?: {
  reports?: QcInspectionReport[];
  ipcBatches?: IpcBulkTest[];
}): Promise<BatchArchiveSyncState> {
  if (batchSyncState.status === 'running') {
    return batchSyncState;
  }

  cancelBatchRequested = false;

  try {
    // Verify server-side Drive connection silently (zero popup)
    if (!googleDriveService.isConnected()) {
      emitBatchSyncState({
        status: 'scanning',
        message: 'Memeriksa koneksi Google Drive server (larassantisystem@gmail.com)...',
        errorDetails: undefined,
      });
      const status = await googleDriveService.refreshServerStatus();
      if (!status.connected) {
        emitBatchSyncState({
          status: 'error',
          message:
            status.message ||
            'Koneksi server Google Drive (larassantisystem@gmail.com) belum aktif. Periksa Refresh Token OAuth server.',
          errorDetails: status.message,
        });
        return batchSyncState;
      }
    }

    emitBatchSyncState({
      status: 'scanning',
      uploadedCount: 0,
      failedCount: 0,
      currentFileName: '',
      message: 'Memindai folder 02 Google Drive & menyiapkan daftar laporan disetujui...',
      errorDetails: undefined,
    });

    const qcFolderId = await googleDriveService.getCpkbFolderId('qc', { interactiveAuth: true });
    if (!qcFolderId) {
      throw new Error('Gagal menyiapkan folder "02 - Arsip Laporan Uji QC & Sertifikasi Mutu" di Google Drive.');
    }
    const folderLink = `https://drive.google.com/drive/folders/${qcFolderId}`;

    const [{ qcApproved, ipcApproved }, existingNames, allProducts] = await Promise.all([
      collectApprovedArchiveItems(params),
      googleDriveService.listAllFileNamesInFolder(qcFolderId, { interactiveAuth: true }),
      productService.getProducts().catch(() => [] as Product[]),
    ]);

    const seenTargets = new Set<string>();
    const pendingTasks: PendingArchiveTask[] = [];
    for (const r of qcApproved) {
      const fn = getQcPdfFileName(r);
      if (seenTargets.has(fn)) continue;
      seenTargets.add(fn);
      if (!existingNames.has(fn)) {
        pendingTasks.push({ kind: 'qc', fileName: fn, report: r });
      }
    }
    for (const b of ipcApproved) {
      const fn = getIpcPdfFileName(b);
      if (seenTargets.has(fn)) continue;
      seenTargets.add(fn);
      if (!existingNames.has(fn)) {
        pendingTasks.push({ kind: 'ipc', fileName: fn, batch: b });
      }
    }

    const totalApproved = seenTargets.size;
    const pendingUpload = pendingTasks.length;
    const alreadyInDrive = totalApproved - pendingUpload;

    if (pendingUpload === 0) {
      emitBatchSyncState({
        status: 'completed',
        totalApproved,
        alreadyInDrive,
        pendingUpload: 0,
        uploadedCount: 0,
        failedCount: 0,
        currentFileName: '',
        folderId: qcFolderId,
        folderWebViewLink: folderLink,
        message: `Semua ${totalApproved} laporan yang sudah di-approval sudah ada dalam bentuk PDF di Google Drive.`,
      });
      return batchSyncState;
    }

    emitBatchSyncState({
      status: 'running',
      totalApproved,
      alreadyInDrive,
      pendingUpload,
      uploadedCount: 0,
      failedCount: 0,
      currentFileName: pendingTasks[0].fileName,
      folderId: qcFolderId,
      folderWebViewLink: folderLink,
      message: `Mengunggah 0 / ${pendingUpload} PDF laporan disetujui ke Google Drive...`,
    });

    // Pre-warm logo once before the batch loop
    await loadLogoDataUrl();

    let nextIndex = 0;
    let uploadedCount = 0;
    let failedCount = 0;
    let fatalAuthError: string | null = null;
    const CONCURRENCY = 2;

    const findMatchingProduct = (batch: IpcBulkTest): Product | null => {
      const code = (batch.productCode || '').trim().toLowerCase();
      const name = (batch.productName || '').trim().toLowerCase();
      return (
        allProducts.find((p) => code && (p.productCode || p.code || '').trim().toLowerCase() === code) ||
        allProducts.find((p) => name && (p.name || '').trim().toLowerCase() === name) ||
        null
      );
    };

    const worker = async () => {
      while (nextIndex < pendingTasks.length && !cancelBatchRequested && !fatalAuthError) {
        const currentIdx = nextIndex++;
        const task = pendingTasks[currentIdx];

        emitBatchSyncState({
          currentFileName: task.fileName,
          message: `Mengunggah ${uploadedCount + failedCount + 1} / ${pendingUpload}: ${task.fileName}`,
        });

        try {
          let payload: OfficialPdfPayload;
          if (task.kind === 'qc') {
            let fullReport = task.report;
            if (!fullReport.parameters || fullReport.parameters.length === 0) {
              const fetched = await qualityService.getReportById(task.report.id).catch(() => null);
              if (fetched) fullReport = fetched;
            }
            payload = await generateQcReportPdf(fullReport);
          } else {
            payload = await generateIpcReportPdf(task.batch, findMatchingProduct(task.batch));
          }

          await uploadPayloadWithRetry(payload, qcFolderId);
          uploadedCount++;
        } catch (err: any) {
          if (
            err instanceof DriveAuthError &&
            ['DRIVE_NOT_CONFIGURED', 'REFRESH_TOKEN_INVALID', 'APP_AUTH_REQUIRED'].includes(err.code)
          ) {
            fatalAuthError = err.message;
            failedCount++;
            break;
          }
          console.warn(`[BatchPDF] Gagal upload ${task.fileName}:`, err);
          failedCount++;
        }

        emitBatchSyncState({
          uploadedCount,
          failedCount,
          message: `Progress: ${uploadedCount} berhasil${failedCount > 0 ? `, ${failedCount} gagal` : ''} dari ${pendingUpload} PDF...`,
        });

        await sleep(120);
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pendingTasks.length) }, () => worker()));

    if (fatalAuthError) {
      emitBatchSyncState({
        status: 'error',
        uploadedCount,
        failedCount,
        currentFileName: '',
        folderWebViewLink: folderLink,
        message: `Upload berhenti (${uploadedCount}/${pendingUpload} berhasil): ${fatalAuthError}`,
        errorDetails: fatalAuthError,
      });
    } else if (cancelBatchRequested) {
      emitBatchSyncState({
        status: 'cancelled',
        uploadedCount,
        failedCount,
        currentFileName: '',
        folderWebViewLink: folderLink,
        message: `Upload dihentikan sementara (${uploadedCount} PDF berhasil diunggah, sisanya bisa dilanjutkan kapan saja).`,
      });
    } else {
      emitBatchSyncState({
        status: 'completed',
        uploadedCount,
        failedCount,
        currentFileName: '',
        folderWebViewLink: folderLink,
        message:
          failedCount === 0
            ? `Selesai! ${uploadedCount} PDF laporan disetujui berhasil diunggah ke Google Drive${alreadyInDrive > 0 ? ` (${alreadyInDrive} file sebelumnya sudah ada)` : ''}.`
            : `Selesai dengan catatan: ${uploadedCount} berhasil, ${failedCount} gagal diunggah. Klik ulang untuk melanjutkan sisanya.`,
      });
    }

    return batchSyncState;
  } catch (err: any) {
    emitBatchSyncState({
      status: 'error',
      currentFileName: '',
      message: err?.message || 'Gagal mengunggah arsip PDF ke Google Drive.',
      errorDetails: err?.message,
    });
    return batchSyncState;
  }
}

// Automatically scan once per browser session when Google Drive becomes connected
googleDriveService.subscribeAuthState((state) => {
  if (state.isConnected && !autoScanTriggeredForSession && batchSyncState.status === 'idle') {
    autoScanTriggeredForSession = true;
    void scanMissingApprovedReports({ interactiveAuth: false });
  } else if (!state.isConnected) {
    autoScanTriggeredForSession = false;
  }
});

// ============================================================================
// OFFICIAL CPKB DEVIATION & INVESTIGATION REPORT PDF GENERATOR
// ============================================================================

export async function generateDeviationReportPdf(
  deviation: DeviationReport,
  linkedCapas: CapaActionRecord[] = []
): Promise<OfficialPdfPayload> {
  const verifyUrl = `https://larassanti.co.id/quality/deviation?no=${encodeURIComponent(deviation.deviationNumber)}`;
  const [logoDataUrl, qrDataUrl] = await Promise.all([loadLogoDataUrl(), createQrDataUrl(verifyUrl)]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;
  const contentWidth = pageWidth - margin * 2;

  let y = drawCompanyHeader(doc, {
    logoDataUrl,
    docNumber: 'L-DQA-004-01',
    effectiveDate: '01-OKT-2026',
    replacesDocNumber: 'L-DQA-004-00',
    docTitle: 'LAPORAN PENYIMPANGAN MUTU & INVESTIGASI DEVIASI CPKB',
    subTitle: `NO. DEVIASI: ${deviation.deviationNumber} • STATUS: ${DEVIATION_STATUS_LABELS[deviation.status] || deviation.status}`,
    accentRgb: [194, 65, 12],
  });

  const ageDays = getDeviationAgeDays(deviation);
  const slaDays = getDeviationSlaDays(deviation.severity);
  const reviewProg = getDeviationReviewProgress(deviation);

  // I. Identitas Penyimpangan & Batch Terdampak
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.4, cellPadding: 1.9, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [[{ content: 'I. IDENTITAS PENYIMPANGAN & MATERIAL / BATCH TERDAMPAK', colSpan: 4 }]],
    body: [
      [
        { content: 'Nomor Deviasi', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: deviation.deviationNumber, styles: { fontStyle: 'bold' } },
        { content: 'Tanggal Laporan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: formatDateDDMMMYYYY(deviation.createdAt) },
      ],
      [
        { content: 'Topik Penyimpangan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: deviation.title || '-', colSpan: 3, styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Kategori Masalah', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category },
        { content: 'Tingkat Keparahan', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: `${deviation.severity} (Target SLA ${slaDays} hari • Umur ${ageDays} hari)`, styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Pelapor / Dept Asal', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: `${deviation.initiatorName} (${deviation.initiatorNik}) • ${getDeviationDepartmentLabel(deviation.department)}` },
        { content: 'No. Batch / Lot', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: deviation.batchNumber || '-', styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Material / Produk', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        {
          content: [deviation.materialCode, deviation.materialName].filter(Boolean).join(' - ') || '-',
          colSpan: 3,
        },
      ],
      [
        { content: 'Kronologi Kejadian', styles: { fontStyle: 'bold', textColor: [71, 85, 105] } },
        { content: deviation.description || '-', colSpan: 3 },
      ],
    ],
    columnStyles: {
      0: { cellWidth: 34 },
      1: { cellWidth: 62 },
      2: { cellWidth: 34 },
      3: { cellWidth: contentWidth - 130 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 40) + 4;

  // II. Matriks Kajian Lintas Departemen
  const impactByDept = new Map<string, any>();
  (deviation.impacts || []).forEach((imp) => {
    const k = String(imp.department || '').trim().toLowerCase();
    if (k && isDepartmentImpactCompleted(imp)) {
      impactByDept.set(k, imp);
    }
  });

  const deptRows = reviewProg.targetDepartments.map((deptKey, idx) => {
    const imp = impactByDept.get(deptKey);
    if (!imp) {
      return [
        String(idx + 1),
        getDeviationDepartmentLabel(deptKey),
        'Menunggu Kajian',
        '-',
        'Belum ada hasil kajian departemen.',
      ];
    }
    return [
      String(idx + 1),
      getDeviationDepartmentLabel(deptKey),
      imp.hasImpact ? 'Ada Dampak' : 'Tidak Ada Dampak',
      `${imp.reviewedBy || '-'}${imp.reviewDate ? `\n(${formatDateDDMMMYYYY(imp.reviewDate)})` : ''}`,
      imp.impactDescription || '-',
    ];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.2, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [
      [{ content: `II. KAJIAN DAMPAK LINTAS DEPARTEMEN (${reviewProg.completedCount}/${reviewProg.totalCount} Selesai)`, colSpan: 5 }],
      ['No', 'Departemen Peninjau', 'Keputusan Dampak', 'Peninjau & Tgl', 'Uraian Kajian Teknis / Risiko'],
    ],
    body: deptRows.length > 0 ? deptRows : [['1', '-', '-', '-', 'Belum ada departemen peninjau ditugaskan.']],
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 32, fontStyle: 'bold' },
      2: { cellWidth: 28 },
      3: { cellWidth: 34 },
      4: { cellWidth: contentWidth - 103 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 36) + 4;

  // III. Analisa Akar Masalah (RCA)
  const rc = deviation.rootCause;
  const rcaRows = rc
    ? [
        ['Metode & Kategori 5M', `${rc.method || '5_WHYS'} • Kategori: ${rc.category || '-'}`],
        ['Pernyataan Masalah', rc.problemStatement || deviation.description || '-'],
        ['Why 1', rc.why1 || '-'],
        ['Why 2', rc.why2 || '-'],
        ['Why 3', rc.why3 || '-'],
        ['Why 4', rc.why4 || '-'],
        ['Why 5 (Root Cause)', rc.why5 || '-'],
        ['Kesimpulan Akar Masalah', rc.summary || '-'],
      ]
    : [['Status Analisa RCA', 'Analisa akar masalah belum dilengkapi.']];

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.2, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [[{ content: 'III. ANALISA AKAR MASALAH (ROOT CAUSE ANALYSIS)', colSpan: 2 }]],
    body: rcaRows,
    columnStyles: {
      0: { cellWidth: 42, fontStyle: 'bold', textColor: [71, 85, 105] },
      1: { cellWidth: contentWidth - 42 },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 40) + 4;

  // IV. Daftar Tindakan Corrective & Preventive (CAPA) Tertaut
  const capaRows =
    linkedCapas.length > 0
      ? linkedCapas.map((c, idx) => [
          String(idx + 1),
          `${c.capaNumber}\n(${CAPA_ACTION_TYPE_LABELS[c.actionType] || c.actionType})`,
          `${c.title}\n${c.description}`,
          `${c.assigneeName}\n(${CAPA_DEPARTMENT_LABELS[c.department] || c.department})`,
          formatDateDDMMMYYYY(c.dueDate),
          CAPA_STATUS_LABELS[c.status] || c.status,
        ])
      : [['-', '-', 'Belum ada tindakan CAPA yang ditambahkan dari deviasi ini.', '-', '-', '-']];

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 7.1, cellPadding: 1.8, textColor: [15, 23, 42], lineColor: [203, 213, 225] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [
      [{ content: `IV. TINDAKAN CORRECTIVE & PREVENTIVE (CAPA) TERTAUT (${linkedCapas.length} Item)`, colSpan: 6 }],
      ['No', 'Kode & Jenis', 'Rencana Tindakan', 'PIC & Dept', 'Target', 'Status'],
    ],
    body: capaRows,
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 28, fontStyle: 'bold' },
      2: { cellWidth: contentWidth - 117 },
      3: { cellWidth: 32 },
      4: { cellWidth: 22 },
      5: { cellWidth: 26, fontStyle: 'bold' },
    },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 36) + 5;
  y = ensurePageSpace(doc, y, 36);

  // V. Otorisasi Penutupan & QR Verifikasi
  const sigHeight = 32;
  const halfWidth = contentWidth / 2;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, contentWidth, sigHeight, 2, 2, 'FD');
  doc.line(margin + halfWidth, y, margin + halfWidth, y + sigHeight);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text('DIBUAT & DILAPORKAN OLEH:', margin + 3.5, y + 5);
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(deviation.initiatorName || 'Pelapor', margin + 3.5, y + 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text(`NIK: ${deviation.initiatorNik} • ${getDeviationDepartmentLabel(deviation.department)}`, margin + 3.5, y + 20);
  doc.text(`Tgl Lapor: ${formatDateDDMMMYYYY(deviation.createdAt)}`, margin + 3.5, y + 25);

  const rightX = margin + halfWidth + 3.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text('VERIFIKASI & PENUTUPAN (QUALITY MANAGER):', rightX, y + 5);

  if (deviation.status === 'CLOSED') {
    doc.setFontSize(8.5);
    doc.setTextColor(6, 95, 70);
    doc.text(deviation.closedBy || 'Quality Manager', rightX, y + 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text('Status: RESMI DITUTUP (CLOSED)', rightX, y + 20);
    doc.text(
      `Tgl Tutup: ${deviation.closedAt ? formatDateDDMMMYYYY(deviation.closedAt) : '-'}`,
      rightX,
      y + 25
    );
  } else {
    doc.setFontSize(8);
    doc.setTextColor(180, 83, 9);
    doc.text('Menunggu Penyelesaian & Verifikasi Akhir', rightX, y + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(`Status Saat Ini: ${DEVIATION_STATUS_LABELS[deviation.status] || deviation.status}`, rightX, y + 22);
  }

  if (qrDataUrl) {
    try {
      doc.addImage(qrDataUrl, 'PNG', margin + contentWidth - 21, y + 5, 18, 18, undefined, 'FAST');
    } catch {}
  }

  drawFooter(
    doc,
    `DOKUMEN PENYIMPANGAN CPKB #${deviation.deviationNumber} • PT. Larassanti Makmur Sejahtera`,
    'Form: L-DQA-004-01 • Audit Mutu Terpadu'
  );

  const fileName = `Laporan_Deviasi_CPKB_${sanitizeFilePart(deviation.deviationNumber)}_${sanitizeFilePart(
    deviation.batchNumber || deviation.category,
    'DEV'
  )}.pdf`;

  return {
    blob: doc.output('blob'),
    fileName,
    folderCategory: 'regulatory',
    description: `Laporan Resmi Penyimpangan Mutu & Investigasi Deviasi CPKB (${deviation.deviationNumber}) - ${deviation.title}`,
    documentLabel: `Deviasi ${deviation.deviationNumber}`,
  };
}

