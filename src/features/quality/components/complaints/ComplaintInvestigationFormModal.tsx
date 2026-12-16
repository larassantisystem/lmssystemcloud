import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, Printer, X } from 'lucide-react';
import {
  COMPLAINT_CHANNEL_LABELS,
  COMPLAINT_CUSTOMER_TYPE_LABELS,
  COMPLAINT_STATUS_LABELS,
  INVESTIGATION_DEPARTMENT_LABELS,
  QualityComplaintRecord,
  formatComplaintExpiredDate,
} from '../../types/complaintTypes';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { printHtmlElement } from '../../../../core/utils/printHelper';
import {
  ComplaintInvestigationFormMeta,
  downloadPdfBlob,
  generateComplaintInvestigationFormPdf,
} from '../../../../core/google/officialReportPdfService';
import { QrCodeBadge } from '../../../../components/QrCodeBadge';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';

interface ComplaintInvestigationFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  complaint: QualityComplaintRecord | null;
  defaultInvestigator?: { name?: string; nik?: string };
}

const COMPLAINT_CHECKLIST_ITEMS = [
  'Pemeriksaan kondisi fisik sampel keluhan pelanggan (warna, aroma, tekstur, pH, kemasan, segel)',
  'Perbandingan dengan sampel pertinggal (Retained Sample) dari batch dan nomor lot yang sama',
  'Penelusuran Catatan Pengolahan & Pengemasan Bets (CPB / BMR) serta catatan IPC terkait',
  'Verifikasi penandaan kode batch, expired date, serta kelayakan bahan kemas primer/sekunder',
  'Pemeriksaan status stok sisa batch di gudang serta evaluasi histori pengiriman / distribusi',
  'Peninjauan kemungkinan keluhan serupa pada batch yang sama atau batch berdekatan',
  'Kesesuaian kondisi penyimpanan, suhu, dan higienitas area produksi / pengemasan terkait',
];

export const ComplaintInvestigationFormModal: React.FC<ComplaintInvestigationFormModalProps> = ({
  isOpen,
  onClose,
  complaint,
  defaultInvestigator,
}) => {
  useEscapeKey(onClose, isOpen && !!complaint);

  const printPagesRef = useRef<HTMLDivElement>(null);
  const [logoFailed, setLogoFailed] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [investigatorName, setInvestigatorName] = useState('');
  const [investigatorNik, setInvestigatorNik] = useState('');
  const [inspectionLocation, setInspectionLocation] = useState('');
  const [inspectionDate, setInspectionDate] = useState('');
  const [inspectionTime, setInspectionTime] = useState('');

  useEffect(() => {
    if (!isOpen || !complaint) return;
    setErrorMsg(null);
    setInvestigatorName(defaultInvestigator?.name || '');
    setInvestigatorNik(defaultInvestigator?.nik || '');
    setInspectionLocation('Lab QC & Area Retained Sample / Produksi');
    setInspectionDate(new Date().toISOString().slice(0, 10));
    setInspectionTime('');
  }, [isOpen, complaint?.id, defaultInvestigator?.name, defaultInvestigator?.nik]);

  if (!isOpen || !complaint) return null;

  const batchListText =
    complaint.affectedBatches && complaint.affectedBatches.length > 0
      ? complaint.affectedBatches
          .map(
            (b) =>
              `${b.batchNumber || '-'}${
                b.expiredDate ? ` (Exp: ${formatComplaintExpiredDate(b.expiredDate)})` : ''
              }`
          )
          .join('; ')
      : complaint.batchNumber || '-';

  const containmentText = complaint.batchActions?.quarantineTriggered
    ? `KARANTINA / HOLD AKTIF (${complaint.batchActions.quarantineLotRef || complaint.batchNumber || '-'})${
        complaint.batchActions.quarantineQtyNote ? ` — ${complaint.batchActions.quarantineQtyNote}` : ''
      }`
    : complaint.investigation?.containment?.warehouseHoldExecuted
    ? 'Hold stok gudang telah dilaksanakan'
    : complaint.investigation?.containment?.containmentActionPlan?.trim() ||
      complaint.investigation?.containment?.coordinationNotes?.trim() ||
      'Belum memerlukan karantina / verifikasi fisik area & retain sample';

  const sampleText = complaint.physicalSampleReceived
    ? `Diterima (${
        complaint.physicalSampleReceivedDate
          ? formatDateDDMMMYYYY(complaint.physicalSampleReceivedDate)
          : 'Tgl tidak dicatat'
      })${
        complaint.investigation?.physicalSampleCondition
          ? ` · Kondisi: ${complaint.investigation.physicalSampleCondition}`
          : ''
      }`
    : 'Belum ada sampel fisik retur / mengandalkan sampel pertinggal (retained)';

  const assignedTaskDepts = Array.from(
    new Set(
      (complaint.investigation?.investigationTasks || [])
        .map((t) => t.departmentLabel || INVESTIGATION_DEPARTMENT_LABELS[t.department] || t.department)
        .filter(Boolean)
    )
  );
  const interviewRowCount = Math.max(4, assignedTaskDepts.length);

  const verifyUrl = `https://larassanti.co.id/quality/complaint?no=${encodeURIComponent(
    complaint.complaintNumber
  )}&form=F-DQA-005-01`;

  const currentMeta: ComplaintInvestigationFormMeta = {
    investigatorName,
    investigatorNik,
    inspectionLocation,
    inspectionDate,
    inspectionTime,
  };

  const handlePrintA4 = () => {
    if (!printPagesRef.current) return;
    setErrorMsg(null);
    printHtmlElement(printPagesRef.current, {
      pageType: 'a4',
      title: `Form_Investigasi_Keluhan_${complaint.complaintNumber}`,
    });
  };

  const handleDownloadPdf = async () => {
    setPdfBusy(true);
    setErrorMsg(null);
    try {
      const payload = await generateComplaintInvestigationFormPdf(complaint, currentMeta);
      downloadPdfBlob(payload.blob, payload.fileName);
    } catch (err: any) {
      console.error('Failed to generate complaint investigation form PDF:', err);
      setErrorMsg(err?.message || 'Gagal menyusun PDF formulir investigasi keluhan.');
    } finally {
      setPdfBusy(false);
    }
  };

  const invDisplay = investigatorName.trim()
    ? `${investigatorName.trim()}${investigatorNik.trim() ? ` (${investigatorNik.trim()})` : ''}`
    : '............................................................';
  const locDisplay = inspectionLocation.trim() || '............................................................';
  const dateDisplay = inspectionDate.trim()
    ? `${formatDateDDMMMYYYY(inspectionDate)}${
        inspectionTime.trim() ? ` · Pukul ${inspectionTime.trim()} WIB` : ' · Pukul ........ WIB'
      }`
    : '........ / ........ / 20.... · Pukul ........ WIB';

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-slate-950/80 backdrop-blur-xs flex flex-col overflow-hidden">
      {/* Top Toolbar */}
      <div className="no-print bg-white border-b border-slate-200 px-4 sm:px-6 py-3 shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-bold text-slate-900">F-DQA-005-01</span>
              <span aria-hidden="true">·</span>
              <span>Formulir Investigasi Keluhan Pelanggan CPKB</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-slate-900">{complaint.complaintNumber}</span>
            </div>
            <h2 className="text-sm font-bold text-slate-900 truncate mt-0.5">
              {complaint.customerName} — {complaint.productName}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrintA4}
              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak Langsung (A4)</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={pdfBusy}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              {pdfBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{pdfBusy ? 'Menyusun PDF...' : 'Unduh PDF'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau"
              className="p-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Optional Pre-Print Field Assignment Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2 border-t border-slate-100 text-xs">
          <label className="block">
            <span className="text-[11px] font-semibold text-slate-600 block mb-1">
              Nama Investigator (Opsional)
            </span>
            <input
              type="text"
              value={investigatorName}
              onChange={(e) => setInvestigatorName(e.target.value)}
              placeholder="Kosongkan untuk tulis tangan"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none text-slate-900"
            />
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold text-slate-600 block mb-1">NIK Investigator</span>
            <input
              type="text"
              value={investigatorNik}
              onChange={(e) => setInvestigatorNik(e.target.value)}
              placeholder="Contoh: 2024012"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none text-slate-900 font-mono"
            />
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold text-slate-600 block mb-1">Area / Lokasi Cek</span>
            <input
              type="text"
              value={inspectionLocation}
              onChange={(e) => setInspectionLocation(e.target.value)}
              placeholder="Lab QC / Gudang / Produksi"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none text-slate-900"
            />
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold text-slate-600 block mb-1">Tanggal Pemeriksaan</span>
            <input
              type="date"
              value={inspectionDate}
              onChange={(e) => setInspectionDate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none text-slate-900 tabular-nums"
            />
          </label>

          <label className="block">
            <span className="text-[11px] font-semibold text-slate-600 block mb-1">Jam (WIB)</span>
            <input
              type="text"
              value={inspectionTime}
              onChange={(e) => setInspectionTime(e.target.value)}
              placeholder="Contoh: 10:30"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:border-slate-400 outline-none text-slate-900 tabular-nums"
            />
          </label>
        </div>

        {errorMsg && (
          <div className="px-3 py-2 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700 font-medium">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Scrollable A4 Preview */}
      <div className="flex-1 overflow-y-auto py-6 px-4 sm:px-8 print:p-0 print:overflow-visible">
        <div
          id="printable-complaint-investigation"
          ref={printPagesRef}
          className="mx-auto w-full max-w-[210mm] space-y-6 print:space-y-0"
        >
          {/* PAGE 1 */}
          <div className="print-page bg-white text-slate-900 shadow-xl border border-slate-300 px-[12mm] py-[10mm] min-h-[297mm] print:min-h-[274mm] print:p-0 print:border-0 print:shadow-none flex flex-col justify-between box-border">
            <div className="space-y-3">
              {/* Kop Perusahaan */}
              <div className="border-b-2 border-slate-900 pb-2.5 flex flex-row items-center justify-between gap-3">
                <div className="flex flex-row items-center gap-3 min-w-0 flex-1">
                  <div className="w-[18mm] h-[14mm] p-1 rounded border border-slate-300 flex items-center justify-center bg-white shrink-0">
                    {!logoFailed ? (
                      <img
                        src="/logo.png"
                        alt="PT. Larassanti Makmur Sejahtera"
                        referrerPolicy="no-referrer"
                        onError={() => setLogoFailed(true)}
                        className="w-[15mm] h-[11.5mm] object-contain"
                      />
                    ) : (
                      <span className="text-[10px] font-bold text-slate-700">LMS</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-extrabold tracking-tight text-slate-900 leading-tight uppercase">
                      PT. LARASSANTI MAKMUR SEJAHTERA
                    </div>
                    <div className="text-[9px] font-semibold text-slate-700 mt-0.5 leading-tight">
                      Industri Kosmetika & Personal Care · Sertifikasi CPKB Golongan A
                    </div>
                    <div className="text-[8px] text-slate-600 mt-0.5 leading-tight">
                      Jl. Pembangunan 3 No.38 A, B, C, D, RT.002/RW.001, Batusari, Batuceper, Tangerang 15121
                    </div>
                  </div>
                </div>

                <div className="border border-slate-300 bg-slate-50 rounded px-2.5 py-1.5 text-[8px] leading-snug shrink-0 w-[54mm] tabular-nums">
                  <div className="flex items-center justify-between gap-1.5 whitespace-nowrap">
                    <span className="text-slate-600">No. Dokumen</span>
                    <span className="font-mono font-bold text-slate-900">: F-DQA-005-01</span>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 whitespace-nowrap">
                    <span className="text-slate-600">Tgl Berlaku</span>
                    <span className="font-semibold text-slate-900">: 01 OKT 2026</span>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 whitespace-nowrap">
                    <span className="text-slate-600">Mengganti</span>
                    <span className="font-mono text-slate-800">: F-DQA-005-00</span>
                  </div>
                </div>
              </div>

              {/* Banner Title + QR */}
              <div className="flex flex-row items-center justify-between gap-3 border-b border-slate-300 pb-2">
                <div className="w-[13mm] shrink-0" aria-hidden="true" />
                <div className="flex-1 text-center min-w-0">
                  <h1 className="text-[12px] font-extrabold tracking-wide text-slate-900 uppercase leading-tight">
                    FORMULIR INVESTIGASI KELUHAN PELANGGAN CPKB
                  </h1>
                  <p className="text-[9px] font-bold text-slate-700 mt-0.5 tabular-nums leading-tight">
                    NO. KOMPLAIN: {complaint.complaintNumber} · RISIKO: {complaint.severity} · KATEGORI:{' '}
                    {complaint.complaintCategory || '-'}
                  </p>
                </div>
                <QrCodeBadge value={verifyUrl} size={46} className="shrink-0 print:shadow-none" />
              </div>

              {/* Section I */}
              <div className="space-y-1">
                <h3 className="text-[10px] font-extrabold text-slate-900 uppercase tracking-wide">
                  I. Informasi Keluhan Pelanggan, Produk / Batch & Penanganan Awal
                </h3>
                <table className="w-full border-collapse text-[9px] text-slate-900">
                  <tbody>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1 w-[20%]">
                        No. Tiket Keluhan
                      </td>
                      <td className="border border-slate-400 px-2 py-1 font-mono font-bold w-[30%]">
                        {complaint.complaintNumber}
                      </td>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1 w-[20%]">
                        Tgl Terima / SLA
                      </td>
                      <td className="border border-slate-400 px-2 py-1 tabular-nums w-[30%]">
                        {formatDateDDMMMYYYY(complaint.receivedDate || complaint.createdAt)} / Batas{' '}
                        {formatDateDDMMMYYYY(complaint.slaDueAt)}
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1">Pelanggan / PIC</td>
                      <td className="border border-slate-400 px-2 py-1">
                        {complaint.customerName} (
                        {COMPLAINT_CUSTOMER_TYPE_LABELS[complaint.customerType] || complaint.customerType}) ·{' '}
                        {complaint.contactPerson || '-'}
                      </td>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1">Kanal / Kontak</td>
                      <td className="border border-slate-400 px-2 py-1">
                        {COMPLAINT_CHANNEL_LABELS[complaint.complaintChannel] || complaint.complaintChannel} ·{' '}
                        {complaint.phoneOrEmail || '-'}
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1">Produk Terdampak</td>
                      <td className="border border-slate-400 px-2 py-1 font-bold">
                        {[complaint.productCode, complaint.productName].filter(Boolean).join(' - ') || '-'}
                      </td>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1">Batch & Exp Date</td>
                      <td className="border border-slate-400 px-2 py-1 font-mono">{batchListText}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1">Sampel Fisik</td>
                      <td className="border border-slate-400 px-2 py-1" colSpan={3}>
                        {sampleText}
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1 align-top">
                        Uraian Keluhan
                      </td>
                      <td className="border border-slate-400 px-2 py-1 leading-snug" colSpan={3}>
                        {complaint.complaintDescription || '-'}
                      </td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1 align-top">
                        Containment / Hold
                      </td>
                      <td className="border border-slate-400 px-2 py-1 leading-snug" colSpan={3}>
                        {containmentText}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Section II */}
              <div className="space-y-1.5">
                <h3 className="text-[10px] font-extrabold text-slate-900 uppercase tracking-wide">
                  II. Penugasan Investigator & Checklist Pemeriksaan CPKB
                </h3>
                <table className="w-full border-collapse text-[9px] text-slate-900">
                  <tbody>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1 w-[20%]">
                        Investigator Lapangan
                      </td>
                      <td className="border border-slate-400 px-2 py-1 w-[30%]">{invDisplay}</td>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1 w-[20%]">
                        Waktu Pemeriksaan
                      </td>
                      <td className="border border-slate-400 px-2 py-1 tabular-nums w-[30%]">{dateDisplay}</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-400 bg-slate-50 font-bold px-2 py-1">Area / Lokasi Cek</td>
                      <td className="border border-slate-400 px-2 py-1" colSpan={3}>
                        {locDisplay}
                      </td>
                    </tr>
                  </tbody>
                </table>

                <table className="w-full border-collapse text-[8.8px] text-slate-900">
                  <thead>
                    <tr className="bg-slate-900 text-white font-bold">
                      <th className="border border-slate-700 px-1.5 py-1 w-7 text-center">No</th>
                      <th className="border border-slate-700 px-2 py-1 text-left w-[40%]">
                        Aspek Pemeriksaan Investigasi Keluhan
                      </th>
                      <th className="border border-slate-700 px-1.5 py-1 text-center w-[21%]">Temuan</th>
                      <th className="border border-slate-700 px-2 py-1 text-left">
                        Catatan Observasi & Hasil Uji (Tulis Tangan)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMPLAINT_CHECKLIST_ITEMS.map((item, idx) => (
                      <tr key={idx}>
                        <td className="border border-slate-400 px-1.5 py-1.5 text-center font-bold align-middle">
                          {idx + 1}
                        </td>
                        <td className="border border-slate-400 px-2 py-1.5 leading-snug align-middle">{item}</td>
                        <td className="border border-slate-400 px-1.5 py-1.5 text-center text-[8px] font-medium align-middle whitespace-nowrap">
                          <div>[ ] Sesuai</div>
                          <div className="mt-0.5">[ ] Menyimpang &nbsp; [ ] N/A</div>
                        </td>
                        <td className="border border-slate-400 px-2 py-1.5 h-[11mm]" />
                      </tr>
                    ))}
                  </tbody>
                </table>

                <div className="border border-slate-400">
                  <div className="bg-slate-50 border-b border-slate-400 px-2 py-1 text-[8.8px] font-bold text-slate-900">
                    Catatan Tambahan Uji Banding Sampel Retur vs Retained Sample (Tulis Tangan):
                  </div>
                  <div className="px-2.5 py-1.5 space-y-4">
                    <div className="border-b border-dotted border-slate-300 h-4" />
                    <div className="border-b border-dotted border-slate-300 h-4" />
                    <div className="border-b border-dotted border-slate-300 h-4" />
                    <div className="border-b border-dotted border-slate-300 h-3" />
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-300 pt-1.5 mt-2 flex items-center justify-between text-[8px] font-mono text-slate-600">
              <span>
                FORM INVESTIGASI KELUHAN PELANGGAN CPKB #{complaint.complaintNumber} · PT. Larassanti Makmur Sejahtera
              </span>
              <span>Form: F-DQA-005-01 · Halaman 1 dari 2</span>
            </div>
          </div>

          {/* PAGE 2 */}
          <div className="print-page bg-white text-slate-900 shadow-xl border border-slate-300 px-[12mm] py-[10mm] min-h-[297mm] print:min-h-[274mm] print:p-0 print:border-0 print:shadow-none flex flex-col justify-between box-border">
            <div className="space-y-4">
              <div className="border border-slate-400 bg-slate-50 px-3 py-2 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-[10px] font-extrabold text-slate-900 uppercase tracking-wide">
                    PT. LARASSANTI MAKMUR SEJAHTERA · FORMULIR INVESTIGASI KELUHAN PELANGGAN CPKB
                  </div>
                  <div className="text-[8.5px] text-slate-700 font-mono tabular-nums">
                    No. Komplain: <strong>{complaint.complaintNumber}</strong> · Form:{' '}
                    <strong>F-DQA-005-01</strong> · Batch: <strong>{complaint.batchNumber || '-'}</strong> · Status:{' '}
                    {COMPLAINT_STATUS_LABELS[complaint.status] || complaint.status} · Halaman 2 dari 2
                  </div>
                </div>
                <QrCodeBadge value={verifyUrl} size={36} className="shrink-0 print:shadow-none" />
              </div>

              <div className="space-y-1">
                <h3 className="text-[10px] font-extrabold text-slate-900 uppercase tracking-wide">
                  III. Catatan Klarifikasi & Investigasi Lintas Departemen
                </h3>
                <table className="w-full border-collapse text-[8.8px] text-slate-900">
                  <thead>
                    <tr className="bg-slate-900 text-white font-bold">
                      <th className="border border-slate-700 px-1.5 py-1 w-7 text-center">No</th>
                      <th className="border border-slate-700 px-2 py-1 text-left w-[26%]">
                        Departemen / Nama Lengkap / NIK
                      </th>
                      <th className="border border-slate-700 px-1.5 py-1 text-center w-[10%]">Jam</th>
                      <th className="border border-slate-700 px-2 py-1 text-left">
                        Ringkasan Temuan & Keterangan Departemen (Tulis Tangan)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: interviewRowCount }, (_, idx) => {
                      const deptLabel = assignedTaskDepts[idx];
                      return (
                        <tr key={idx}>
                          <td className="border border-slate-400 px-1.5 py-2 text-center font-bold align-top">
                            {idx + 1}
                          </td>
                          <td className="border border-slate-400 px-2 py-2 align-top text-[8px] text-slate-800 space-y-2">
                            <div className="font-bold text-slate-900">
                              Dept: {deptLabel || '..............................'}
                            </div>
                            <div>Nama: ......................................</div>
                            <div>NIK: ........................................</div>
                          </td>
                          <td className="border border-slate-400 px-1.5 py-2 text-center align-top text-[8px] text-slate-500">
                            .... : ....
                          </td>
                          <td
                            className={`border border-slate-400 px-2 py-2 align-top ${
                              interviewRowCount > 5 ? 'h-[16mm]' : 'h-[20mm]'
                            }`}
                          />
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="border border-slate-400">
                <div className="bg-slate-50 border-b border-slate-400 px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide text-slate-900">
                  IV. Kesimpulan Sementara Investigator & Usulan Tindak Lanjut (Tulis Tangan)
                </div>
                <div className="px-2.5 py-2 space-y-5">
                  <div className="border-b border-dotted border-slate-300 h-4" />
                  <div className="border-b border-dotted border-slate-300 h-4" />
                  <div className="border-b border-dotted border-slate-300 h-4" />
                  <div className="border-b border-dotted border-slate-300 h-4" />
                  <div className="border-b border-dotted border-slate-300 h-4" />
                  <div className="border-b border-dotted border-slate-300 h-4" />
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <h3 className="text-[10px] font-extrabold text-slate-900 uppercase tracking-wide">
                  V. Pengesahan & Tanda Tangan Investigasi Keluhan
                </h3>
                <div className="grid grid-cols-3 gap-3 text-[8.5px] text-slate-900">
                  {[
                    {
                      title: 'Dilaksanakan Oleh (Investigator)',
                      nameVal: investigatorName.trim() || '........................................',
                      nikVal: investigatorNik.trim() || '....................',
                    },
                    {
                      title: 'Perwakilan Departemen Terkait',
                      nameVal: '........................................',
                      nikVal: '....................',
                    },
                    {
                      title: 'Diterima & Diverifikasi (QA / QM)',
                      nameVal: '........................................',
                      nikVal: '....................',
                    },
                  ].map((box, idx) => (
                    <div key={idx} className="border border-slate-400 flex flex-col justify-between">
                      <div className="bg-slate-50 border-b border-slate-400 px-2 py-1.5 font-bold text-center text-[8.5px]">
                        {box.title}
                      </div>
                      <div className="h-[18mm] flex items-center justify-center text-[8px] text-slate-400">
                        (Tanda Tangan)
                      </div>
                      <div className="px-2 py-1.5 border-t border-slate-200 space-y-1 text-[8px]">
                        <div className="truncate">Nama : {box.nameVal}</div>
                        <div>NIK : {box.nikVal}</div>
                        <div>Tgl / Jam : ........ / ........ / 20....</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-300 pt-1.5 mt-2 flex items-center justify-between text-[8px] font-mono text-slate-600">
              <span>
                FORM INVESTIGASI KELUHAN PELANGGAN CPKB #{complaint.complaintNumber} · PT. Larassanti Makmur Sejahtera
              </span>
              <span>Form: F-DQA-005-01 · Halaman 2 dari 2</span>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
