import React, { useEffect, useState } from 'react';
import { X, ShieldAlert, CheckCircle2, AlertTriangle, Plus, ArrowRight, Lock, Save, FileText, Package, ArrowUpRight } from 'lucide-react';
import { DeviationReport, RootCauseAnalysis } from '../../types/deviationTypes';
import { deviationService } from '../../services/deviationService';
import { capaService } from '../../services/capaService';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_DEPARTMENT_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
  getCapaOverdueDays,
} from '../../types/capaTypes';
import { supabase, isSupabaseConfigured } from '../../../../core/auth/supabaseClient';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';

interface DeviationDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  deviation: DeviationReport | null;
  onUpdated: () => void;
  currentUser: { name: string; nik: string; role: string; department?: string };
  initialTab?: 'info' | 'review' | 'rca' | 'capa' | 'closure';
}

export const DeviationDetailModal: React.FC<DeviationDetailModalProps> = ({
  isOpen,
  onClose,
  deviation,
  onUpdated,
  currentUser,
  initialTab = 'review',
}) => {
  useEscapeKey(onClose, isOpen && !!deviation);

  const [activeTab, setActiveTab] = React.useState<'sop12' | 'info' | 'review' | 'rca' | 'capa' | 'closure'>(initialTab);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Centralized CAPA state linked to this deviation
  const [linkedCapas, setLinkedCapas] = useState<CapaActionRecord[]>([]);
  const [loadingCapas, setLoadingCapas] = useState(false);
  const [employees, setEmployees] = useState<{ nik: string; name: string; department: string }[]>([]);

  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [isOpen, initialTab, deviation?.id]);

  // State for adding a new department impact review
  const [newImpactDept, setNewImpactDept] = useState<string>(currentUser.department || 'production');
  const [newImpactHasImpact, setNewImpactHasImpact] = useState<boolean>(true);
  const [newImpactDesc, setNewImpactDesc] = useState<string>('');

  // RCA Form State
  const [rcaMethod, setRcaMethod] = useState<'5_WHYS' | 'FISHBONE' | 'GENERAL' | 'TIERED_FISHBONE_WHY'>(deviation?.rootCause?.method || '5_WHYS');
  const [rcaCategory, setRcaCategory] = useState<'MAN' | 'MACHINE' | 'MATERIAL' | 'METHOD' | 'ENVIRONMENT'>(deviation?.rootCause?.category || 'PROCESS' as any);
  const [problemStatement, setProblemStatement] = useState(deviation?.rootCause?.problemStatement || deviation?.description || '');
  const [why1, setWhy1] = useState(deviation?.rootCause?.why1 || '');
  const [why2, setWhy2] = useState(deviation?.rootCause?.why2 || '');
  const [why3, setWhy3] = useState(deviation?.rootCause?.why3 || '');
  const [why4, setWhy4] = useState(deviation?.rootCause?.why4 || '');
  const [why5, setWhy5] = useState(deviation?.rootCause?.why5 || '');
  const [rcaSummary, setRcaSummary] = useState(deviation?.rootCause?.summary || '');

  // New CAPA Form State (creates item directly in Centralized CAPA Control Center)
  const [newCapaTitle, setNewCapaTitle] = useState('');
  const [newCapaDesc, setNewCapaDesc] = useState('');
  const [newCapaType, setNewCapaType] = useState<'CORRECTIVE' | 'PREVENTIVE'>('CORRECTIVE');
  const [newCapaAssigneeNik, setNewCapaAssigneeNik] = useState('');
  const [newCapaAssigneeName, setNewCapaAssigneeName] = useState('');
  const [newCapaDept, setNewCapaDept] = useState(currentUser.department || 'production');
  const [newCapaDueDate, setNewCapaDueDate] = useState(() => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));

  const loadLinkedCapas = async (forceRefresh = false) => {
    if (!deviation) return;
    setLoadingCapas(true);
    try {
      const items = await capaService.getCapasBySource(
        'DEVIATION',
        deviation.id,
        deviation.deviationNumber,
        forceRefresh
      );
      setLinkedCapas(items);
    } catch {
      setLinkedCapas([]);
    } finally {
      setLoadingCapas(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !deviation) return;
    loadLinkedCapas(true);

    if (isSupabaseConfigured && supabase) {
      (async () => {
        try {
          const { data } = await supabase
            .from('profiles')
            .select('nik, name, department')
            .order('name', { ascending: true });
          if (Array.isArray(data) && data.length > 0) {
            setEmployees(data);
            if (!newCapaAssigneeNik) {
              const matched = data.find((e: any) => e.department === (deviation.department || 'production')) || data[0];
              setNewCapaAssigneeNik(matched.nik);
              setNewCapaAssigneeName(matched.name);
              setNewCapaDept(matched.department || 'production');
            }
          }
        } catch {}
      })();
    }

    const onCapaUpdated = () => loadLinkedCapas(true);
    window.addEventListener('capa_actions_updated', onCapaUpdated);
    return () => window.removeEventListener('capa_actions_updated', onCapaUpdated);
  }, [isOpen, deviation?.id]);

  if (!isOpen || !deviation) return null;

  const pendingCapas = linkedCapas.filter((c) => c.status !== 'VERIFIED');
  const verifiedCapasCount = linkedCapas.filter((c) => c.status === 'VERIFIED').length;
  const hasUnverifiedCapas = pendingCapas.length > 0;

  const openCentralCapaMenu = () => {
    onClose();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('navigate-to-module', { detail: { tab: 'capa' } }));
    }
  };

  const isAdminOrQa = currentUser.role === 'admin' || currentUser.role === 'manager' || currentUser.department === 'quality';

  const handleUpdateStatus = async (newStatus: 'DRAFT' | 'REVIEW' | 'CAPA' | 'CLOSED') => {
    try {
      setErrorMsg(null);
      setSuccessMsg(null);
      setIsSubmitting(true);

      if (newStatus === 'CLOSED') {
        const eligibility = await capaService.checkSourceClosureEligibility('DEVIATION', deviation.id);
        if (!eligibility.canClose) {
          setErrorMsg(
            eligibility.reason ||
              'Deviasi tidak dapat ditutup sebelum seluruh item CAPA berstatus Terverifikasi QA.'
          );
          setIsSubmitting(false);
          return;
        }
      }

      await deviationService.updateDeviation(deviation.id, {
        status: newStatus,
        closedAt: newStatus === 'CLOSED' ? new Date().toISOString() : undefined,
        closedBy: newStatus === 'CLOSED' ? currentUser.name : undefined,
      });
      onUpdated();
      if (newStatus === 'CLOSED') {
        setSuccessMsg('Laporan deviasi telah diverifikasi dan resmi ditutup.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal memperbarui status deviasi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveRca = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setErrorMsg(null);
      setSuccessMsg(null);
      setIsSubmitting(true);
      const rootCause: RootCauseAnalysis = {
        method: rcaMethod,
        category: rcaCategory,
        problemStatement,
        why1,
        why2,
        why3,
        why4,
        why5,
        summary: rcaSummary,
      };

      await deviationService.updateDeviation(deviation.id, {
        rootCause,
        status: deviation.status === 'REVIEW' ? 'CAPA' : deviation.status,
      });
      onUpdated();
      setSuccessMsg('Analisis Root Cause berhasil disimpan.');
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal menyimpan RCA.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddCapa = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!newCapaTitle.trim() || !newCapaDesc.trim() || !newCapaAssigneeName.trim() || !newCapaDueDate) {
      setErrorMsg('Mohon lengkapi judul, deskripsi CAPA, PIC penanggung jawab, dan tanggal target selesai.');
      return;
    }

    try {
      setIsSubmitting(true);
      const created = await capaService.createCapa(
        {
          sourceType: 'DEVIATION',
          sourceId: deviation.id,
          sourceNumber: deviation.deviationNumber,
          sourceTitle: deviation.title,
          actionType: newCapaType,
          severity: deviation.severity,
          title: newCapaTitle.trim(),
          description: newCapaDesc.trim(),
          rootCauseSummary: rcaSummary || deviation.rootCause?.summary || undefined,
          department: newCapaDept || 'production',
          assigneeNik: newCapaAssigneeNik || 'PIC-MANUAL',
          assigneeName: newCapaAssigneeName.trim(),
          dueDate: newCapaDueDate,
        },
        {
          nik: currentUser.nik,
          name: currentUser.name,
          role: currentUser.role,
          department: currentUser.department,
        }
      );

      if (deviation.status === 'DRAFT' || deviation.status === 'REVIEW') {
        await deviationService.updateDeviation(deviation.id, { status: 'CAPA' });
      }

      setNewCapaTitle('');
      setNewCapaDesc('');
      await loadLinkedCapas(true);
      onUpdated();
      setSuccessMsg(`Item ${created.capaNumber} berhasil ditambahkan dan dikirim ke Menu Kontrol CAPA.`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal menambahkan aksi CAPA.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateSeverity = async (newSeverity: 'MINOR' | 'MAJOR' | 'CRITICAL') => {
    try {
      await deviationService.updateDeviation(deviation.id, { severity: newSeverity });
      onUpdated();
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal memperbarui tingkat keparahan.');
    }
  };

  const handleUpdateImpact = async (deptIdx: number, hasImpact: boolean, desc: string) => {
    const impacts = [...(deviation.impacts || [])];
    impacts[deptIdx] = {
      ...impacts[deptIdx],
      hasImpact,
      impactDescription: desc,
      reviewedBy: currentUser.name,
      reviewDate: new Date().toISOString(),
    };
    await deviationService.updateDeviation(deviation.id, { impacts });
    onUpdated();
  };

  const handleAddNewImpact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newImpactDesc.trim()) {
      alert('Mohon tuliskan hasil kajian/analisis dampak departemen.');
      return;
    }

    try {
      setIsSubmitting(true);
      const existingImpacts = deviation.impacts || [];
      const filtered = existingImpacts.filter(
        (i) => i.department.toLowerCase() !== newImpactDept.toLowerCase()
      );

      const newEntry = {
        department: newImpactDept,
        hasImpact: newImpactHasImpact,
        impactDescription: newImpactDesc.trim(),
        reviewedBy: `${currentUser.name} (${currentUser.nik})`,
        reviewDate: new Date().toISOString(),
      };

      const updatedImpacts = [...filtered, newEntry];
      const updatedStatus = deviation.status === 'DRAFT' ? 'REVIEW' : deviation.status;

      await deviationService.updateDeviation(deviation.id, {
        impacts: updatedImpacts,
        status: updatedStatus,
      });

      setNewImpactDesc('');
      onUpdated();
      alert('Kajian departemen berhasil disimpan.');
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal menyimpan kajian departemen.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl shadow-2xl max-w-4xl w-full border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-gradient-to-r from-orange-600 to-amber-600 p-6 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-sm flex items-center justify-center">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono bg-white/20 px-2.5 py-0.5 rounded-md text-xs font-bold">{deviation.deviationNumber}</span>
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                  deviation.status === 'CLOSED' ? 'bg-emerald-500 text-white' :
                  deviation.status === 'CAPA' ? 'bg-amber-400 text-slate-950' :
                  deviation.status === 'REVIEW' ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  Status: {deviation.status}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-black mt-1">{deviation.title}</h2>
            </div>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer">
            <X className="w-4 h-4 text-white" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-6 shrink-0 overflow-x-auto">
          {[
            { id: 'sop12', label: '12 Tahapan SOP' },
            { id: 'info', label: '1. Detail & Laporan' },
            { id: 'review', label: '2. Kajian Departemen' },
            { id: 'rca', label: '3. Analisa Root Cause' },
            { id: 'capa', label: '4. Tindakan CAPA' },
            { id: 'closure', label: '5. Verifikasi & Otorisasi' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-3 text-xs font-bold border-b-2 transition-all cursor-pointer whitespace-nowrap ${
                activeTab === tab.id
                  ? 'border-orange-600 text-orange-600 bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div className="p-6 overflow-y-auto flex-1 space-y-6 text-xs text-slate-800">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* TAB: 12 TAHAPAN SOP */}
          {activeTab === 'sop12' && (
            <div className="space-y-4">
              <div className="bg-orange-50 border border-orange-200 rounded-2xl p-4">
                <h3 className="font-bold text-orange-900 text-sm mb-1">Alur Tahapan Penanganan Penyimpangan Mutu (12 SOP)</h3>
                <p className="text-orange-700 text-xs">
                  Berikut adalah 12 tahapan resmi beserta penanggung jawab (PIC) untuk setiap deviasi yang tercatat dalam sistem sesuai standar operasional prosedur.
                </p>
              </div>

              <div className="space-y-3">
                {[
                  { no: 1, stage: 'Pelaporan dan registrasi penyimpangan', pic: 'Departemen pelapor / QA', status: 'Selesai', desc: 'Pencatatan awal laporan penyimpangan ke dalam sistem.' },
                  { no: 2, stage: 'Uraian kejadian dan persyaratan yang tidak terpenuhi', pic: 'Departemen pelapor', status: 'Selesai', desc: 'Pengisian kronologi detail dan standar/persyaratan yang dilanggar.' },
                  { no: 3, stage: 'Tindakan segera dan pengamanan produk/proses', pic: 'Departemen terkait', status: deviation?.status !== 'DRAFT' ? 'Selesai' : 'Sedang Berjalan', desc: 'Karantina produk atau penghentian sementara proses terdampak.' },
                  { no: 4, stage: 'Klasifikasi kategori dan tingkat risiko', pic: 'QA', status: deviation?.severity ? 'Selesai' : 'Menunggu QM', desc: 'Penentuan tingkat keparahan (Minor, Major, Critical) oleh Quality Manager.' },
                  { no: 5, stage: 'Kajian departemen terkait sesuai kategori penyimpangan', pic: 'Departemen yang ditunjuk', status: Array.isArray(deviation?.impacts) && deviation.impacts.length > 0 ? 'Selesai' : 'Belum Mulai', desc: 'Evaluasi lintas departemen terhadap dampak penyimpangan.' },
                  { no: 6, stage: 'Investigasi dan pengumpulan bukti', pic: 'Departemen terkait bersama QA', status: deviation?.rootCause ? 'Selesai' : 'Belum Mulai', desc: 'Pengumpulan data pendukung, catatan batch, dan kondisi mesin.' },
                  { no: 7, stage: 'Analisis akar penyebab', pic: 'Departemen penyebab / terkait bersama QA', status: deviation?.rootCause ? 'Selesai' : 'Belum Mulai', desc: 'Analisis Root Cause (menggunakan 5 Whys / Fishbone / General).' },
                  { no: 8, stage: 'Penilaian dampak dan keputusan terhadap produk', pic: 'QA bersama departemen terkait', status: deviation?.status === 'CAPA' || deviation?.status === 'CLOSED' ? 'Selesai' : 'Belum Mulai', desc: 'Keputusan disposition produk (Lulus Ber-deviasi, Rework, Reject).' },
                  { no: 9, stage: 'Penyusunan dan penugasan CAPA', pic: 'Departemen penanggung jawab dan QA', status: linkedCapas.length > 0 ? 'Selesai' : 'Belum Mulai', desc: 'Penambahan item Corrective & Preventive yang diteruskan ke Kontrol CAPA.' },
                  { no: 10, stage: 'Pelaksanaan CAPA di Kontrol CAPA', pic: 'PIC yang ditetapkan', status: linkedCapas.some(c => c.status === 'IN_PROGRESS' || c.status === 'COMPLETED' || c.status === 'VERIFIED') ? 'Berjalan / Selesai' : 'Belum Mulai', desc: 'Eksekusi oleh PIC masing-masing aksi beserta lampiran bukti Drive.' },
                  { no: 11, stage: 'Verifikasi efektivitas CAPA', pic: 'QA dan departemen terkait', status: linkedCapas.length > 0 && linkedCapas.every(c => c.status === 'VERIFIED') ? 'Selesai' : 'Belum Mulai', desc: 'Validasi efektivitas oleh QA/QM di Kontrol CAPA sebelum deviasi ditutup.' },
                  { no: 12, stage: 'Kesimpulan dan penutupan laporan', pic: 'QA / pejabat berwenang', status: deviation?.status === 'CLOSED' ? 'Selesai (Closed)' : 'Belum Mulai', desc: 'Otorisasi akhir dan penutupan resmi laporan deviasi oleh Quality Manager.' },
                ].map((item) => (
                  <div key={item.no} className="bg-white border border-slate-200 rounded-2xl p-4 flex items-start gap-4 shadow-2xs hover:border-orange-300 transition-all">
                    <div className="w-8 h-8 rounded-xl bg-orange-100 text-orange-800 font-black text-xs flex items-center justify-center shrink-0">
                      {item.no}
                    </div>
                    <div className="flex-1 space-y-1">
                      <div className="flex items-center justify-between">
                        <h4 className="font-bold text-slate-900">{item.stage}</h4>
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          item.status.includes('Selesai') || item.status === 'Selesai (Closed)' ? 'bg-emerald-100 text-emerald-800' :
                          item.status.includes('Berjalan') ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {item.status}
                        </span>
                      </div>
                      <p className="text-slate-600 text-xs">{item.desc}</p>
                      <p className="text-[11px] text-slate-400 font-medium">
                        Penanggung Jawab (PIC): <strong className="text-slate-700">{item.pic}</strong>
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 1: INFO & LAPORAN */}
          {activeTab === 'info' && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div>
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Kategori</span>
                  <span className="font-bold text-slate-900">{deviation.category}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Keparahan (Pengkajian QM)</span>
                  {isAdminOrQa ? (
                    <select
                      value={deviation.severity}
                      onChange={(e) => handleUpdateSeverity(e.target.value as any)}
                      className="mt-0.5 border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold bg-white focus:outline-none focus:ring-1 focus:ring-orange-500"
                    >
                      <option value="MINOR">MINOR</option>
                      <option value="MAJOR">MAJOR</option>
                      <option value="CRITICAL">CRITICAL</option>
                    </select>
                  ) : (
                    <span className={`font-bold ${deviation.severity === 'CRITICAL' ? 'text-rose-600' : 'text-amber-600'}`}>
                      {deviation.severity}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Pelapor</span>
                  <span className="font-bold text-slate-900">{deviation.initiatorName} ({deviation.department})</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 font-bold block">Tanggal Laporan</span>
                  <span className="font-medium text-slate-700">{new Date(deviation.createdAt).toLocaleString('id-ID')}</span>
                </div>
              </div>

              {(deviation.batchNumber || deviation.materialName) && (
                <div className="bg-orange-50 border border-orange-200 p-4 rounded-2xl flex items-center gap-3">
                  <Package className="w-5 h-5 text-orange-600 shrink-0" />
                  <div>
                    <span className="font-bold text-orange-900 block">Informasi Material / Produk Terdampak:</span>
                    <p className="text-[11px] text-orange-800">
                      {deviation.batchNumber && `No. Batch: ${deviation.batchNumber} | `}
                      {deviation.materialCode && `Kode: ${deviation.materialCode} | `}
                      {deviation.materialName && `Nama: ${deviation.materialName}`}
                    </p>
                  </div>
                </div>
              )}

              <div>
                <span className="font-bold text-slate-700 uppercase tracking-wide block mb-1.5">Kronologi & Deskripsi Penyimpangan</span>
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-slate-800 leading-relaxed font-medium">
                  {deviation.description}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                {deviation.status === 'DRAFT' && (
                  <button
                    onClick={() => handleUpdateStatus('REVIEW')}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <span>Mulai Kajian Departemen (Review)</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: KAJIAN DEPARTEMEN */}
          {activeTab === 'review' && (
            <div className="space-y-6">
              <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 text-blue-950 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-sm block mb-1">Form Kajian & Penilaian Dampak Lintas Departemen</span>
                  <p className="text-[11px] text-blue-800 leading-relaxed">
                    Setiap kepala/representatif departemen terkait wajib mengkaji dan memberikan masukan teknis/operasional mengenai potensi dampak penyimpangan ini terhadap mutu, jadwal, dan kehandalan proses.
                  </p>
                </div>
              </div>

              {/* Form Input/Tambah Kajian Departemen */}
              <form onSubmit={handleAddNewImpact} className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <h3 className="font-bold text-slate-900 text-xs flex items-center gap-2">
                    <Plus className="w-4 h-4 text-orange-600" />
                    <span>Tambah / Perbarui Kajian Departemen</span>
                  </h3>
                  <span className="text-[10px] text-slate-500">Peninjau: <b>{currentUser.name}</b> ({currentUser.department || 'user'})</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Departemen Peninjau</label>
                    <select
                      value={newImpactDept}
                      onChange={(e) => setNewImpactDept(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 bg-white"
                    >
                      <option value="production">Produksi</option>
                      <option value="warehouse">Gudang / Warehouse</option>
                      <option value="quality">Quality (QC/QA)</option>
                      <option value="engineering">Teknik / Maintenance</option>
                      <option value="rnd">RnD</option>
                      <option value="ppic">PPIC</option>
                      <option value="procurement">Procurement</option>
                      <option value="sales">Sales / Marketing</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Apakah Ada Dampak?</label>
                    <select
                      value={newImpactHasImpact ? 'yes' : 'no'}
                      onChange={(e) => setNewImpactHasImpact(e.target.value === 'yes')}
                      className={`w-full border rounded-xl px-3 py-2 font-bold ${
                        newImpactHasImpact ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      <option value="yes">⚠️ Ya, Ada Dampak Operasional</option>
                      <option value="no">✅ Tidak Ada Dampak</option>
                    </select>
                  </div>

                  <div className="sm:col-span-1 flex items-end">
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full py-2 px-4 bg-orange-600 hover:bg-orange-700 text-white font-bold rounded-xl shadow-xs transition-colors cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <Save className="w-4 h-4" />
                      <span>{isSubmitting ? 'Menyimpan...' : 'Simpan Kajian'}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Hasil Kajian & Analisis Risiko Departemen <span className="text-rose-500">*</span></label>
                  <textarea
                    rows={3}
                    required
                    value={newImpactDesc}
                    onChange={(e) => setNewImpactDesc(e.target.value)}
                    placeholder="Tuliskan analisis rinci mengenai dampak pada alur kerja, mutu produk, keamanan, atau jadwal operasional..."
                    className="w-full border border-slate-300 rounded-xl p-3 font-medium bg-white focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              </form>

              {/* List Kajian Terdaftar */}
              <div className="space-y-3">
                <h4 className="font-bold text-slate-800 text-xs uppercase tracking-wider flex items-center gap-2">
                  <FileText className="w-4 h-4 text-slate-500" />
                  <span>Daftar Kajian Lintas Departemen Terdaftar ({deviation.impacts?.length || 0})</span>
                </h4>

                {(!Array.isArray(deviation.impacts) || deviation.impacts.length === 0) ? (
                  <div className="p-6 bg-slate-50 border border-slate-200 border-dashed rounded-2xl text-center text-slate-400 italic">
                    Belum ada kajian departemen yang disubmit. Gunakan form di atas untuk menambahkan kajian.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3">
                    {deviation.impacts.map((imp, idx) => (
                      <div key={idx} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs space-y-2">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                          <div className="flex items-center gap-2">
                            <span className="font-black uppercase tracking-wider text-slate-900 bg-slate-100 px-3 py-1 rounded-lg">
                              Departemen: {imp.department}
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                              imp.hasImpact ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                            }`}>
                              {imp.hasImpact ? '⚠️ Ada Dampak' : '✅ Tidak Ada Dampak'}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-medium">
                            {imp.reviewedBy ? `Oleh ${imp.reviewedBy}` : 'Belum direview'} • {imp.reviewDate ? new Date(imp.reviewDate).toLocaleDateString('id-ID') : ''}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 font-medium leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-100">
                          {imp.impactDescription || 'Tidak ada catatan khusus.'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
                {deviation.status === 'REVIEW' && (
                  <button
                    onClick={() => handleUpdateStatus('CAPA')}
                    className="px-5 py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <span>Lanjut ke Analisis RCA & CAPA</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: ROOT CAUSE ANALYSIS (RCA) */}
          {activeTab === 'rca' && (
            <form onSubmit={handleSaveRca} className="space-y-4">
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-amber-950">
                <span className="font-bold block mb-1">Analisa Akar Masalah (*Root Cause Analysis - 5 Whys*)</span>
                <p className="text-[11px] text-amber-900">
                  Gunakan metode 5 Whys untuk menemukan akar penyebab masalah secara mendalam agar pencegahan efektif.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Metode Analisa</label>
                  <select
                    value={rcaMethod}
                    onChange={(e: any) => setRcaMethod(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 font-medium bg-white"
                  >
                    <option value="5_WHYS">5 Whys Analysis</option>
                    <option value="FISHBONE">Fishbone (Ishikawa)</option>
                    <option value="GENERAL">General Investigation</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Kategori Akar Masalah</label>
                  <select
                    value={rcaCategory}
                    onChange={(e: any) => setRcaCategory(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 font-medium bg-white"
                  >
                    <option value="MAN">Man (Manusia / Operator)</option>
                    <option value="MACHINE">Machine (Mesin / Alat)</option>
                    <option value="MATERIAL">Material (Bahan Baku / Kemas)</option>
                    <option value="METHOD">Method (SOP / Prosedur)</option>
                    <option value="ENVIRONMENT">Environment (Lingkungan)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <label className="block font-bold text-slate-800">Pertanyaan Mengapa (*5 Whys Steps*)</label>
                {[
                  { label: 'Why 1 (Mengapa terjadi masalah utama?)', val: why1, setVal: setWhy1 },
                  { label: 'Why 2 (Mengapa hal tersebut bisa terjadi?)', val: why2, setVal: setWhy2 },
                  { label: 'Why 3 (Mengapa kondisi itu timbul?)', val: why3, setVal: setWhy3 },
                  { label: 'Why 4 (Mengapa sistem/prosedur meloloskan?)', val: why4, setVal: setWhy4 },
                  { label: 'Why 5 (Akar Penyebab Utama / Root Cause)', val: why5, setVal: setWhy5 },
                ].map((w, i) => (
                  <div key={i}>
                    <span className="text-[10px] font-bold text-slate-500 block mb-0.5">{w.label}</span>
                    <input
                      type="text"
                      value={w.val}
                      onChange={(e) => w.setVal(e.target.value)}
                      placeholder={`Langkah ${i + 1}...`}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 font-medium bg-white"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Kesimpulan Akar Masalah (*Root Cause Summary*)</label>
                <textarea
                  rows={3}
                  value={rcaSummary}
                  onChange={(e) => setRcaSummary(e.target.value)}
                  placeholder="Ringkasan akar penyebab utama yang akan diselesaikan melalui tindakan CAPA..."
                  className="w-full border border-slate-300 rounded-xl p-3 font-medium text-slate-900"
                />
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-6 py-2.5 bg-orange-600 hover:bg-orange-700 text-white rounded-xl font-bold shadow-md shadow-orange-600/20 cursor-pointer flex items-center gap-2"
                >
                  <Save className="w-4 h-4" />
                  <span>Simpan Analisa Root Cause</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 4: TAMBAH & PANTAU CAPA (EKSEKUSI TERPUSAT DI MENU CAPA) */}
          {activeTab === 'capa' && (
            <div className="space-y-5">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="font-bold text-slate-900 block">
                    Penambahan Tindakan Corrective & Preventive (CAPA)
                  </span>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Tambahkan item CAPA dari deviasi ini. Seluruh pengerjaan progres oleh PIC, lampiran Drive, dan verifikasi QA dikontrol di Menu Kontrol CAPA.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openCentralCapaMenu}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Kelola di Menu CAPA</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Add CAPA Form */}
              {deviation.status !== 'CLOSED' && (
                <form onSubmit={handleAddCapa} className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                  <span className="font-bold text-slate-900 block">Tambah Aksi CAPA Baru ke Kontrol CAPA</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Jenis Aksi</label>
                      <select
                        value={newCapaType}
                        onChange={(e) => setNewCapaType(e.target.value as 'CORRECTIVE' | 'PREVENTIVE')}
                        className="w-full border border-slate-300 rounded-xl px-3 py-2 font-medium bg-white"
                      >
                        <option value="CORRECTIVE">Corrective Action (Koreksi)</option>
                        <option value="PREVENTIVE">Preventive Action (Pencegahan)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Target Selesai (Due Date)</label>
                      <input
                        type="date"
                        required
                        value={newCapaDueDate}
                        onChange={(e) => setNewCapaDueDate(e.target.value)}
                        className="w-full border border-slate-300 rounded-xl px-3 py-2 font-mono bg-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">PIC Penanggung Jawab</label>
                      {employees.length > 0 ? (
                        <select
                          value={newCapaAssigneeNik}
                          onChange={(e) => {
                            const emp = employees.find((x) => x.nik === e.target.value);
                            if (emp) {
                              setNewCapaAssigneeNik(emp.nik);
                              setNewCapaAssigneeName(emp.name);
                              setNewCapaDept(emp.department || 'production');
                            }
                          }}
                          className="w-full border border-slate-300 rounded-xl px-3 py-2 font-medium bg-white"
                        >
                          <option value="">-- Pilih Karyawan PIC --</option>
                          {employees.map((emp) => (
                            <option key={emp.nik} value={emp.nik}>
                              {emp.name} ({emp.nik}) · {CAPA_DEPARTMENT_LABELS[emp.department] || emp.department}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          required
                          value={newCapaAssigneeName}
                          onChange={(e) => {
                            setNewCapaAssigneeName(e.target.value);
                            if (!newCapaAssigneeNik) setNewCapaAssigneeNik('PIC-MANUAL');
                          }}
                          placeholder="Nama PIC / Staf..."
                          className="w-full border border-slate-300 rounded-xl px-3 py-2 font-medium bg-white"
                        />
                      )}
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Departemen Pelaksana</label>
                      <select
                        value={newCapaDept}
                        onChange={(e) => setNewCapaDept(e.target.value)}
                        className="w-full border border-slate-300 rounded-xl px-3 py-2 font-medium bg-white"
                      >
                        {Object.entries(CAPA_DEPARTMENT_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Judul Singkat Tindakan CAPA</label>
                    <input
                      type="text"
                      required
                      value={newCapaTitle}
                      onChange={(e) => setNewCapaTitle(e.target.value)}
                      placeholder="Contoh: Kalibrasi ulang timbangan & sosialisasi SOP penimbangan"
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 font-medium bg-white"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Deskripsi & Kriteria Penyelesaian</label>
                    <textarea
                      rows={2}
                      required
                      value={newCapaDesc}
                      onChange={(e) => setNewCapaDesc(e.target.value)}
                      placeholder="Rincian aksi perbaikan/pencegahan yang harus dikerjakan PIC..."
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 font-medium bg-white"
                    />
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Tambahkan & Kirim ke Menu CAPA</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Read-Only Summary List of Linked CAPAs */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-900">
                    Daftar CAPA Terhubung ({verifiedCapasCount}/{linkedCapas.length} Terverifikasi)
                  </h4>
                  {linkedCapas.length > 0 && (
                    <button
                      type="button"
                      onClick={openCentralCapaMenu}
                      className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>Eksekusi & Verifikasi di Menu CAPA</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {loadingCapas ? (
                  <p className="text-center text-slate-400 py-6">Memuat status CAPA dari Menu CAPA...</p>
                ) : linkedCapas.length > 0 ? (
                  linkedCapas.map((capa) => {
                    const overdueDays = getCapaOverdueDays(capa);
                    return (
                      <div key={capa.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="font-mono font-bold text-slate-900">{capa.capaNumber}</span>
                            <span>·</span>
                            <span className={capa.actionType === 'CORRECTIVE' ? 'text-blue-700 font-semibold' : 'text-indigo-700 font-semibold'}>
                              {CAPA_ACTION_TYPE_LABELS[capa.actionType]}
                            </span>
                            {overdueDays > 0 && (
                              <>
                                <span>·</span>
                                <span className="font-bold text-red-600 tabular-nums">
                                  Terlambat {overdueDays} hari
                                </span>
                              </>
                            )}
                          </div>
                          <div className="font-bold text-slate-900">{capa.title}</div>
                          <p className="text-[11px] text-slate-500">
                            PIC: <strong className="text-slate-800">{capa.assigneeName}</strong> · Target:{' '}
                            <strong className={`font-mono tabular-nums ${overdueDays > 0 ? 'text-red-600' : 'text-slate-800'}`}>
                              {formatDateDDMMMYYYY(capa.dueDate)}
                            </strong>{' '}
                            · {capa.evidenceFiles.length} lampiran Drive
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 whitespace-nowrap">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                capa.status === 'VERIFIED'
                                  ? 'bg-emerald-600'
                                  : capa.status === 'COMPLETED'
                                  ? 'bg-blue-600'
                                  : capa.status === 'IN_PROGRESS'
                                  ? 'bg-amber-500'
                                  : 'bg-slate-400'
                              }`}
                            />
                            <span>{CAPA_STATUS_LABELS[capa.status]}</span>
                          </span>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-center text-slate-400 py-6">
                    Belum ada tindakan CAPA yang ditambahkan dari deviasi ini.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* TAB 5: CLOSURE & VERIFICATION */}
          {activeTab === 'closure' && (
            <div className="space-y-5">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 space-y-4">
                <span className="font-bold text-slate-900 text-sm block">Ringkasan Verifikasi Mutu Akhir</span>
                <p className="text-slate-600 leading-relaxed">
                  Sebelum laporan deviasi dapat ditutup (Closed), pastikan seluruh kajian departemen telah diisi, analisis root cause telah lengkap, dan seluruh item CAPA di Menu Kontrol CAPA telah berstatus Terverifikasi QA.
                </p>

                {hasUnverifiedCapas && deviation.status !== 'CLOSED' && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                    <div className="font-bold text-amber-950 flex items-center gap-2">
                      <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>
                        Penutupan Deviasi Terkunci: {pendingCapas.length} dari {linkedCapas.length} CAPA Belum Selesai & Terverifikasi
                      </span>
                    </div>
                    <ul className="space-y-1 text-[11px] text-amber-900 pl-6 list-disc">
                      {pendingCapas.map((pc) => (
                        <li key={pc.id}>
                          <span className="font-mono font-semibold">{pc.capaNumber}</span> — {pc.title} ({CAPA_STATUS_LABELS[pc.status]} · PIC {pc.assigneeName})
                        </li>
                      ))}
                    </ul>
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={openCentralCapaMenu}
                        className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <span>Selesaikan / Verifikasi di Menu CAPA</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {isAdminOrQa ? (
                  <div className="pt-2 flex items-center gap-3">
                    {deviation.status !== 'CLOSED' ? (
                      <button
                        type="button"
                        disabled={isSubmitting || hasUnverifiedCapas}
                        onClick={() => handleUpdateStatus('CLOSED')}
                        className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white rounded-xl font-bold flex items-center gap-2 cursor-pointer"
                      >
                        <CheckCircle2 className="w-5 h-5" />
                        <span>Verifikasi & Tutup Laporan Deviasi (Close Deviation)</span>
                      </button>
                    ) : (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 font-bold flex items-center gap-2">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                        <span>Laporan Deviasi telah resmi ditutup oleh {deviation.closedBy || 'QA Manager'} pada {deviation.closedAt ? new Date(deviation.closedAt).toLocaleString('id-ID') : 'Selesai'}.</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-xs font-medium flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>Hanya Quality Manager atau Administrator yang berwenang menutup laporan deviasi.</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
