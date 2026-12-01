import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { logisticsStore } from '../../services/store';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { useToast } from '../../context/ToastContext';
import {
  diffDaysIso,
  formatDecimalId,
  formatIdrCurrency,
  formatShortWibDate,
  getTodayWibIso,
  parseAccountingNumber,
  parseExcelDateToIso
} from '../../utils/financeExcelUtils';

export type PaymentStatusFaktur = 'SEBELUM' | 'SESUAI' | 'SETELAH' | 'BELUM / MACET';

export interface OverdueReceivableRecord {
  id: string;
  periodDate: string;
  periodMonth: string;
  namaPelanggan: string;
  noFaktur: string;
  tglFaktur: string | null;
  netDays: number;
  netCategory: string;
  jatuhTempo: string | null;
  totalFaktur: number;
  jumlahPembayaran: number;
  tglTerimaPayment: string | null;
  umurJtHari: number;
  statusFaktur: PaymentStatusFaktur;
  uploadedBy?: string | null;
}

type UploadMode = 'append' | 'replace';

interface ParsedOverduePreviewRow {
  namaPelanggan: string;
  noFaktur: string;
  tglFaktur: string | null;
  netDays: number;
  netCategory: string;
  jatuhTempo: string | null;
  totalFaktur: number;
  jumlahPembayaran: number;
  tglTerimaPayment: string | null;
  umurJtHari: number;
  statusFaktur: PaymentStatusFaktur;
}

const STANDARD_NET_CATEGORIES = [
  'C.O.D.',
  '3 HARI',
  '7 HARI',
  '14 HARI',
  '21 HARI',
  '28 HARI',
  '30 HARI'
];

const normalizeHeaderText = (v: unknown): string =>
  String(v ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const addDaysToIso = (isoDate: string | null, days: number): string | null => {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const [y, m, d] = isoDate.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + (Number.isFinite(days) ? days : 0)));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
};

const resolveNetDaysAndCategory = (raw: unknown): { netDays: number; netCategory: string } => {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s || s === '-' || s === '0' || s.includes('COD') || s.includes('C.O.D') || s.includes('TUNAI')) {
    return { netDays: 0, netCategory: 'C.O.D.' };
  }
  const match = s.match(/(\d+)/);
  const parsed = match ? Number(match[1]) : 0;
  const days = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
  if (days === 0) return { netDays: 0, netCategory: 'C.O.D.' };
  return { netDays: days, netCategory: `${days} HARI` };
};

const formatPeriodMonthLabel = (ym: string): string => {
  if (!/^\d{4}-\d{2}$/.test(ym)) return ym || '-';
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, 1);
  return dt.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
};

const computeStatusAndAge = (
  jatuhTempo: string | null,
  jumlahPembayaran: number,
  tglTerimaPayment: string | null,
  todayWib: string
): { umurJtHari: number; statusFaktur: PaymentStatusFaktur } => {
  if (jumlahPembayaran <= 0 || !tglTerimaPayment) {
    const umurJtHari = jatuhTempo ? diffDaysIso(todayWib, jatuhTempo) : 0;
    return { umurJtHari, statusFaktur: 'BELUM / MACET' };
  }
  const umurJtHari = jatuhTempo ? diffDaysIso(tglTerimaPayment, jatuhTempo) : 0;
  if (umurJtHari < 0) return { umurJtHari, statusFaktur: 'SEBELUM' };
  if (umurJtHari === 0) return { umurJtHari, statusFaktur: 'SESUAI' };
  return { umurJtHari, statusFaktur: 'SETELAH' };
};

export const PiutangMacetPage: React.FC = () => {
  const { addNotification } = useToast();
  const todayWib = useMemo(() => getTodayWibIso(), []);

  const [records, setRecords] = useState<OverdueReceivableRecord[]>([]);
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [selectedPeriodMonth, setSelectedPeriodMonth] = useState<string>('all');
  const [selectedPeriodDate, setSelectedPeriodDate] = useState<string>('');
  const [selectedNetCategory, setSelectedNetCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Upload Excel Modal State
  const [isUploadOpen, setIsUploadOpen] = useState<boolean>(false);
  const [periodDateInput, setPeriodDateInput] = useState<string>(todayWib);
  const [uploadMode, setUploadMode] = useState<UploadMode>('append');
  const [confirmOverwriteChecked, setConfirmOverwriteChecked] = useState<boolean>(false);
  const [uploadFileName, setUploadFileName] = useState<string>('');
  const [parsedPreview, setParsedPreview] = useState<ParsedOverduePreviewRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Delete Period Modal State
  const [deletePeriodTarget, setDeletePeriodTarget] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const fetchRecords = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetchWithTimeout('/api/finance/overdue-receivables', {
        method: 'GET',
        credentials: 'include',
        headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
        timeoutMs: 12000
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || `Gagal memuat data (${res.status})`);
      }
      setRecords(Array.isArray(json.records) ? json.records : []);
      setAvailablePeriods(Array.isArray(json.availablePeriods) ? json.availablePeriods : []);
    } catch (err: any) {
      setLoadError(err?.message || 'Gagal memuat data analisa Piutang Macet dari server.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRecords(true);
  }, [fetchRecords]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await fetchRecords(false);
    setTimeout(() => setIsRefreshing(false), 300);
  };

  // Filtered records (by periodMonth, periodDate, netCategory, status, search)
  const periodScopedRecords = useMemo(() => {
    return records.filter(r => {
      if (selectedPeriodMonth !== 'all' && r.periodMonth !== selectedPeriodMonth) return false;
      if (selectedPeriodDate && r.periodDate !== selectedPeriodDate) return false;
      return true;
    });
  }, [records, selectedPeriodMonth, selectedPeriodDate]);

  const netCategoryOptions = useMemo(() => {
    const extras = new Set<string>();
    records.forEach(r => {
      if (r.netCategory && !STANDARD_NET_CATEGORIES.includes(r.netCategory)) {
        extras.add(r.netCategory);
      }
    });
    return [
      ...STANDARD_NET_CATEGORIES,
      ...Array.from(extras).sort((a, b) => a.localeCompare(b, 'id-ID'))
    ];
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodScopedRecords.filter(r => {
      if (selectedNetCategory !== 'all' && r.netCategory !== selectedNetCategory) return false;
      if (selectedStatus !== 'all' && r.statusFaktur !== selectedStatus) return false;
      if (q) {
        const hay = `${r.namaPelanggan} ${r.noFaktur} ${r.netCategory} ${r.statusFaktur}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [periodScopedRecords, selectedNetCategory, selectedStatus, searchQuery]);

  // Analisa dashboard uses period-scoped + search/net/status?
  // Note: To keep the two analytical tables consistent with period filter & search while letting row clicks toggle cross-filtering cleanly,
  // we compute Net Pelanggan & Faktur Terbayar from `analysisBaseRecords` (filtered by periodMonth, periodDate, searchQuery).
  const analysisBaseRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodScopedRecords.filter(r => {
      if (selectedNetCategory !== 'all' && r.netCategory !== selectedNetCategory) return false;
      if (q) {
        const hay = `${r.namaPelanggan} ${r.noFaktur} ${r.netCategory} ${r.statusFaktur}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [periodScopedRecords, selectedNetCategory, searchQuery]);

  const analysisMetrics = useMemo(() => {
    const totalCount = analysisBaseRecords.length;
    const totalNominal = analysisBaseRecords.reduce((acc, r) => acc + Number(r.totalFaktur || 0), 0);
    const totalPaid = analysisBaseRecords.reduce((acc, r) => acc + Number(r.jumlahPembayaran || 0), 0);

    // 1. Net Pelanggan Rekap
    const netMap = new Map<string, { category: string; count: number; nominal: number }>();
    STANDARD_NET_CATEGORIES.forEach(cat => {
      netMap.set(cat, { category: cat, count: 0, nominal: 0 });
    });
    analysisBaseRecords.forEach(r => {
      const cat = r.netCategory || 'C.O.D.';
      const cur = netMap.get(cat) || { category: cat, count: 0, nominal: 0 };
      cur.count += 1;
      cur.nominal += Number(r.totalFaktur || 0);
      netMap.set(cat, cur);
    });

    const netRows = Array.from(netMap.values()).map(item => ({
      ...item,
      pctCount: totalCount > 0 ? (item.count / totalCount) * 100 : 0,
      pctNominal: totalNominal > 0 ? (item.nominal / totalNominal) * 100 : 0
    }));

    // 2. Faktur Terbayar Rekap
    const statusOrder: PaymentStatusFaktur[] = ['SEBELUM', 'SESUAI', 'SETELAH', 'BELUM / MACET'];
    const statusMap = new Map<
      PaymentStatusFaktur,
      { status: PaymentStatusFaktur; label: string; count: number; nominal: number }
    >([
      ['SEBELUM', { status: 'SEBELUM', label: 'SEBELUM (Sebelum Jatuh Tempo)', count: 0, nominal: 0 }],
      ['SESUAI', { status: 'SESUAI', label: 'SESUAI (Tepat Jatuh Tempo)', count: 0, nominal: 0 }],
      ['SETELAH', { status: 'SETELAH', label: 'SETELAH (Lewat Jatuh Tempo)', count: 0, nominal: 0 }],
      ['BELUM / MACET', { status: 'BELUM / MACET', label: 'BELUM / MACET (Belum Dibayar)', count: 0, nominal: 0 }]
    ]);

    analysisBaseRecords.forEach(r => {
      const st = (statusMap.has(r.statusFaktur) ? r.statusFaktur : 'SESUAI') as PaymentStatusFaktur;
      const cur = statusMap.get(st)!;
      cur.count += 1;
      cur.nominal += Number(r.totalFaktur || 0);
    });

    const statusRows = statusOrder
      .filter(st => st !== 'BELUM / MACET' || (statusMap.get('BELUM / MACET')?.count ?? 0) > 0)
      .map(st => {
        const cur = statusMap.get(st)!;
        return {
          ...cur,
          pctCount: totalCount > 0 ? (cur.count / totalCount) * 100 : 0,
          pctNominal: totalNominal > 0 ? (cur.nominal / totalNominal) * 100 : 0
        };
      });

    // 3. Kesimpulan Kepatuhan Jatuh Tempo
    const sebelum = statusMap.get('SEBELUM')!;
    const sesuai = statusMap.get('SESUAI')!;
    const setelah = statusMap.get('SETELAH')!;
    const belum = statusMap.get('BELUM / MACET')!;

    const compliantCount = sebelum.count + sesuai.count;
    const compliantNominal = sebelum.nominal + sesuai.nominal;
    const lateCount = setelah.count + belum.count;
    const lateNominal = setelah.nominal + belum.nominal;

    const pctBeforeCount = totalCount > 0 ? (sebelum.count / totalCount) * 100 : 0;
    const pctExactCount = totalCount > 0 ? (sesuai.count / totalCount) * 100 : 0;
    const pctLatePaidCount = totalCount > 0 ? (setelah.count / totalCount) * 100 : 0;
    const pctUnpaidCount = totalCount > 0 ? (belum.count / totalCount) * 100 : 0;

    const pctBeforeNominal = totalNominal > 0 ? (sebelum.nominal / totalNominal) * 100 : 0;
    const pctExactNominal = totalNominal > 0 ? (sesuai.nominal / totalNominal) * 100 : 0;
    const pctLatePaidNominal = totalNominal > 0 ? (setelah.nominal / totalNominal) * 100 : 0;
    const pctUnpaidNominal = totalNominal > 0 ? (belum.nominal / totalNominal) * 100 : 0;

    return {
      totalCount,
      totalNominal,
      totalPaid,
      netRows,
      statusRows,
      unpaidCount: belum.count,
      unpaidNominal: belum.nominal,
      lateOnlyCount: setelah.count,
      compliant: {
        count: compliantCount,
        nominal: compliantNominal,
        pctCount: pctBeforeCount + pctExactCount,
        pctNominal: pctBeforeNominal + pctExactNominal
      },
      late: {
        count: lateCount,
        nominal: lateNominal,
        pctCount: pctLatePaidCount + pctUnpaidCount,
        pctNominal: pctLatePaidNominal + pctUnpaidNominal
      }
    };
  }, [analysisBaseRecords]);

  // Excel Parser
  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setUploadFileName(file.name);

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', cellDates: false });
      const firstSheetName = wb.SheetNames[0];
      if (!firstSheetName) {
        throw new Error('File Excel tidak memiliki sheet yang dapat dibaca.');
      }
      const ws = wb.Sheets[firstSheetName];
      const matrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
      if (!Array.isArray(matrix) || matrix.length === 0) {
        throw new Error('Isi sheet Excel kosong.');
      }

      let headerRowIdx = -1;
      for (let r = 0; r < Math.min(matrix.length, 25); r++) {
        const rowNorm = (matrix[r] || []).map(normalizeHeaderText).join('|');
        if (
          rowNorm.includes('nofaktur') ||
          rowNorm.includes('faktur') ||
          rowNorm.includes('namapelanggan') ||
          rowNorm.includes('pelanggan')
        ) {
          headerRowIdx = r;
          break;
        }
      }

      const startRow = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
      const headerCells = headerRowIdx >= 0 ? (matrix[headerRowIdx] || []).map(normalizeHeaderText) : [];

      const findColIndex = (patterns: string[], fallbackIdx: number): number => {
        if (headerCells.length === 0) return fallbackIdx;
        const found = headerCells.findIndex(h => patterns.some(p => h.includes(p)));
        return found >= 0 ? found : fallbackIdx;
      };

      const colPelanggan = findColIndex(['namapelanggan', 'pelanggan', 'customer'], 0);
      const colNoFaktur = findColIndex(['nofaktur', 'nomorfaktur', 'faktur', 'invoice'], 1);
      const colTglFaktur = findColIndex(['tglfaktur', 'tanggalfaktur'], 2);
      const colNetDays = findColIndex(['netdays', 'syarat', 'netpelanggan', 'net', 'top', 'term'], 3);
      const colJatuhTempo = findColIndex(['jatuhtempo', 'tgljt', 'duedate'], 4);
      const colTotalFaktur = findColIndex(['totalfaktur', 'nilaifaktur', 'jumlahfaktur'], 5);
      const colPembayaran = findColIndex(['jumlahpembayaran', 'pembayaran', 'bayar', 'terbayar'], 6);
      const colTglTerima = findColIndex(['tglterima', 'lastpayment', 'tglbayar', 'tanggalterima', 'paymentdate'], 7);

      const rows: ParsedOverduePreviewRow[] = [];
      let lastPelanggan = '';

      for (let r = startRow; r < matrix.length; r++) {
        const row = matrix[r] || [];
        const nonEmpty = row.some(cell => String(cell ?? '').trim() !== '');
        if (!nonEmpty) continue;

        const rawPelanggan = String(row[colPelanggan] ?? '').trim();
        const rawNoFaktur = String(row[colNoFaktur] ?? '').trim();
        const rawTglFaktur = parseExcelDateToIso(row[colTglFaktur]);
        const { netDays, netCategory } = resolveNetDaysAndCategory(row[colNetDays]);
        const rawJatuhTempo = parseExcelDateToIso(row[colJatuhTempo]);
        const totalFaktur = parseAccountingNumber(row[colTotalFaktur]);
        const jumlahPembayaran = parseAccountingNumber(row[colPembayaran]);
        const tglTerimaPayment = parseExcelDateToIso(row[colTglTerima]);

        const combinedCheck = `${rawPelanggan} ${rawNoFaktur}`.toLowerCase();
        if (
          combinedCheck.includes('grand total') ||
          combinedCheck.startsWith('total ') ||
          combinedCheck === 'total' ||
          combinedCheck.includes('subtotal')
        ) {
          continue;
        }

        if (rawPelanggan && rawPelanggan !== '-') {
          lastPelanggan = rawPelanggan;
        }

        if (!rawNoFaktur || rawNoFaktur === '-') {
          continue;
        }
        const noFakturLower = rawNoFaktur.toLowerCase();
        if (noFakturLower === 'no. faktur' || noFakturLower === 'no faktur') {
          continue;
        }

        const namaPelanggan = rawPelanggan || lastPelanggan;
        if (!namaPelanggan) continue;

        const jatuhTempo = rawJatuhTempo || addDaysToIso(rawTglFaktur, netDays);
        const { umurJtHari, statusFaktur } = computeStatusAndAge(
          jatuhTempo,
          jumlahPembayaran,
          tglTerimaPayment,
          todayWib
        );

        rows.push({
          namaPelanggan,
          noFaktur: rawNoFaktur,
          tglFaktur: rawTglFaktur,
          netDays,
          netCategory,
          jatuhTempo,
          totalFaktur,
          jumlahPembayaran,
          tglTerimaPayment,
          umurJtHari,
          statusFaktur
        });
      }

      if (rows.length === 0) {
        throw new Error(
          'Tidak ditemukan baris faktur yang valid. Pastikan kolom sesuai template Piutang Macet.'
        );
      }

      setParsedPreview(rows);
    } catch (err: any) {
      setParsedPreview([]);
      setParseError(err?.message || 'Gagal membaca file Excel.');
    }
  };

  const handleConfirmUpload = async () => {
    if (parsedPreview.length === 0) return;
    if (!periodDateInput) {
      setParseError('Mohon pilih tanggal periode / bulan rekap terlebih dahulu.');
      addNotification('sla_warning', 'Periode Belum Dipilih', 'Mohon pilih tanggal periode / bulan rekap terlebih dahulu.');
      return;
    }
    if (uploadMode === 'replace' && !confirmOverwriteChecked) {
      setParseError('Centang konfirmasi Timpa Data untuk mengganti seluruh data periode ini.');
      addNotification('sla_warning', 'Konfirmasi Timpa Data', 'Centang konfirmasi Timpa Data untuk mengganti seluruh data periode ini.');
      return;
    }

    setIsUploading(true);
    try {
      const res = await fetchWithTimeout('/api/finance/overdue-receivables/import', {
        method: 'POST',
        credentials: 'include',
        headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          periodDate: periodDateInput,
          mode: uploadMode,
          rows: parsedPreview
        }),
        timeoutMs: 25000
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || `Gagal menyimpan data (${res.status})`);
      }

      addNotification(
        'delivery',
        'Analisa Piutang Macet Disimpan',
        `Berhasil menyimpan ${json.importedCount || parsedPreview.length} faktur untuk periode ${formatPeriodMonthLabel(periodDateInput.slice(0, 7))}.`
      );
      setIsUploadOpen(false);
      setParsedPreview([]);
      setUploadFileName('');
      setConfirmOverwriteChecked(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedPeriodMonth(periodDateInput.slice(0, 7));
      setSelectedPeriodDate('');
      await fetchRecords(false);
    } catch (err: any) {
      const msg = err?.message || 'Gagal menyimpan data analisa Piutang Macet.';
      setParseError(msg);
      addNotification('sla_warning', 'Gagal Menyimpan Data', msg);
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteSingleRow = async (rec: OverdueReceivableRecord) => {
    try {
      const res = await fetchWithTimeout(
        `/api/finance/overdue-receivables/${encodeURIComponent(rec.id)}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
          timeoutMs: 10000
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || 'Gagal menghapus data faktur.');
      }
      setRecords(prev => prev.filter(item => item.id !== rec.id));
      addNotification('delivery', 'Faktur Dihapus', `Faktur ${rec.noFaktur} berhasil dihapus.`);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menghapus Faktur', err?.message || 'Gagal menghapus data faktur.');
    }
  };

  const handleDeletePeriod = async () => {
    if (!deletePeriodTarget) return;
    setIsDeleting(true);
    try {
      const res = await fetchWithTimeout(
        `/api/finance/overdue-receivables?periodMonth=${encodeURIComponent(deletePeriodTarget)}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
          timeoutMs: 12000
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || 'Gagal menghapus data periode.');
      }
      addNotification(
        'delivery',
        'Periode Dihapus',
        `Seluruh data Piutang Macet periode ${formatPeriodMonthLabel(deletePeriodTarget)} berhasil dihapus.`
      );
      if (selectedPeriodMonth === deletePeriodTarget) {
        setSelectedPeriodMonth('all');
      }
      setDeletePeriodTarget(null);
      await fetchRecords(false);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menghapus Periode', err?.message || 'Gagal menghapus data periode.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      [
        'Nama Pelanggan',
        'No. Faktur',
        'Tgl Faktur',
        'Net Days Syarat Pelanggan',
        'Jatuh Tempo',
        'Total Faktur',
        'Jumlah Pembayaran',
        'Tgl Terima / Last Payment'
      ],
      ['TOKO MAJU JAYA', 'INV-2026-001', '01 Nop 2026', 14, '15 Nop 2026', 5000000, 5000000, '13 Nop 2026'],
      ['CV BERKAH ABADI', 'INV-2026-002', '05 Nop 2026', 7, '12 Nop 2026', 3250000, 3250000, '12 Nop 2026'],
      ['UD SUMBER REJEKI', 'INV-2026-003', '02 Nop 2026', 30, '02 Des 2026', 8400000, 8400000, '06 Des 2026'],
      ['TOKO TUNAI MANDIRI', 'INV-2026-004', '10 Nop 2026', 0, '10 Nop 2026', 1750000, 0, '-']
    ];
    const ws = XLSX.utils.aoa_to_sheet(sampleRows);
    ws['!cols'] = [
      { wch: 24 },
      { wch: 16 },
      { wch: 14 },
      { wch: 22 },
      { wch: 14 },
      { wch: 16 },
      { wch: 18 },
      { wch: 22 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template_Piutang_Macet');
    XLSX.writeFile(wb, 'Template_Analisa_Piutang_Macet.xlsx');
  };

  const handleExportExcel = () => {
    if (analysisBaseRecords.length === 0) {
      addNotification('sla_warning', 'Data Kosong', 'Tidak ada data analisa piutang untuk diekspor.');
      return;
    }

    const periodLabel =
      selectedPeriodMonth === 'all' ? 'Semua Periode' : formatPeriodMonthLabel(selectedPeriodMonth);

    // Sheet 1: Analisa_Piutang (formatted 2 decimals)
    const aoa: any[][] = [
      ['HASIL ANALISA PEMBAYARAN PIUTANG — PT ANUGRAH KEMASAN KREATIF'],
      ['Periode Analisa', periodLabel, '', 'Diekspor Pada', formatShortWibDate(todayWib)],
      [],
      ['1. REKAP NET PELANGGAN'],
      ['NET PELANGGAN', 'JUMLAH FAKTUR', 'PERSENTASE (%)', 'NOMINAL FAKTUR (Rp)', 'PERSENTASE (%)'],
      ...analysisMetrics.netRows.map(r => [
        r.category,
        r.count,
        Number((r.pctCount / 100).toFixed(4)),
        Number(r.nominal.toFixed(2)),
        Number((r.pctNominal / 100).toFixed(4))
      ]),
      [
        'TOTAL',
        analysisMetrics.totalCount,
        analysisMetrics.totalCount > 0 ? 1 : 0,
        Number(analysisMetrics.totalNominal.toFixed(2)),
        analysisMetrics.totalNominal > 0 ? 1 : 0
      ],
      [],
      ['2. REKAP FAKTUR TERBAYAR'],
      ['FAKTUR TERBAYAR', 'JUMLAH FAKTUR', 'PERSENTASE (%)', 'NOMINAL FAKTUR (Rp)', 'PERSENTASE (%)'],
      ...analysisMetrics.statusRows.map(r => [
        r.status,
        r.count,
        Number((r.pctCount / 100).toFixed(4)),
        Number(r.nominal.toFixed(2)),
        Number((r.pctNominal / 100).toFixed(4))
      ]),
      [
        'TOTAL',
        analysisMetrics.totalCount,
        analysisMetrics.totalCount > 0 ? 1 : 0,
        Number(analysisMetrics.totalNominal.toFixed(2)),
        analysisMetrics.totalNominal > 0 ? 1 : 0
      ],
      [],
      ['3. KESIMPULAN KEPATUHAN JATUH TEMPO'],
      ['KATEGORI KEPATUHAN', 'JUMLAH FAKTUR', 'PERSENTASE FAKTUR (%)', 'NOMINAL (Rp)', 'PERSENTASE NOMINAL (%)'],
      [
        'SESUAI JATUH TEMPO (SEBELUM + SESUAI)',
        analysisMetrics.compliant.count,
        Number((analysisMetrics.compliant.pctCount / 100).toFixed(4)),
        Number(analysisMetrics.compliant.nominal.toFixed(2)),
        Number((analysisMetrics.compliant.pctNominal / 100).toFixed(4))
      ],
      [
        'LEBIH DARI JATUH TEMPO (SETELAH + BELUM / MACET)',
        analysisMetrics.late.count,
        Number((analysisMetrics.late.pctCount / 100).toFixed(4)),
        Number(analysisMetrics.late.nominal.toFixed(2)),
        Number((analysisMetrics.late.pctNominal / 100).toFixed(4))
      ]
    ];

    const wsSummary = XLSX.utils.aoa_to_sheet(aoa);
    wsSummary['!cols'] = [{ wch: 44 }, { wch: 16 }, { wch: 20 }, { wch: 22 }, { wch: 22 }];

    // Apply 2-decimal formatting to summary cells
    const netStartRow = 6; // 1-indexed row 6
    const netEndRow = netStartRow + analysisMetrics.netRows.length; // includes TOTAL
    for (let r = netStartRow; r <= netEndRow; r++) {
      const cCell = wsSummary[`C${r}`];
      const dCell = wsSummary[`D${r}`];
      const eCell = wsSummary[`E${r}`];
      if (cCell) cCell.z = '0.00%';
      if (dCell) dCell.z = '#,##0.00';
      if (eCell) eCell.z = '0.00%';
    }

    const statusStartRow = netEndRow + 4;
    const statusEndRow = statusStartRow + analysisMetrics.statusRows.length;
    for (let r = statusStartRow; r <= statusEndRow; r++) {
      const cCell = wsSummary[`C${r}`];
      const dCell = wsSummary[`D${r}`];
      const eCell = wsSummary[`E${r}`];
      if (cCell) cCell.z = '0.00%';
      if (dCell) dCell.z = '#,##0.00';
      if (eCell) eCell.z = '0.00%';
    }

    const conclStartRow = statusEndRow + 4;
    for (let r = conclStartRow; r <= conclStartRow + 1; r++) {
      const cCell = wsSummary[`C${r}`];
      const dCell = wsSummary[`D${r}`];
      const eCell = wsSummary[`E${r}`];
      if (cCell) cCell.z = '0.00%';
      if (dCell) dCell.z = '#,##0.00';
      if (eCell) eCell.z = '0.00%';
    }

    // Sheet 2: Rincian_Faktur
    const detailRows = filteredRecords.map(r => ({
      Periode: r.periodMonth,
      'Tgl Rekap': r.periodDate,
      'Nama Pelanggan': r.namaPelanggan,
      'No. Faktur': r.noFaktur,
      'Tgl Faktur': r.tglFaktur || '-',
      'Net Days': r.netDays,
      'Net Pelanggan': r.netCategory,
      'Jatuh Tempo': r.jatuhTempo || '-',
      'Total Faktur': Number(Number(r.totalFaktur || 0).toFixed(2)),
      'Jumlah Pembayaran': Number(Number(r.jumlahPembayaran || 0).toFixed(2)),
      'Tgl Terima / Last Payment': r.tglTerimaPayment || '-',
      'Umur JT (Hari)': r.umurJtHari,
      Status: r.statusFaktur
    }));
    const wsDetail = XLSX.utils.json_to_sheet(detailRows);
    wsDetail['!cols'] = [
      { wch: 11 },
      { wch: 12 },
      { wch: 28 },
      { wch: 18 },
      { wch: 12 },
      { wch: 10 },
      { wch: 14 },
      { wch: 12 },
      { wch: 18 },
      { wch: 18 },
      { wch: 22 },
      { wch: 14 },
      { wch: 16 }
    ];
    for (let r = 2; r <= detailRows.length + 1; r++) {
      const iCell = wsDetail[`I${r}`];
      const jCell = wsDetail[`J${r}`];
      if (iCell) iCell.z = '#,##0.00';
      if (jCell) jCell.z = '#,##0.00';
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Analisa_Piutang');
    XLSX.utils.book_append_sheet(wb, wsDetail, 'Rincian_Faktur');
    const suffix = selectedPeriodMonth === 'all' ? todayWib : selectedPeriodMonth;
    XLSX.writeFile(wb, `Analisa_Piutang_Macet_${suffix}.xlsx`);
  };

  const previewSummary = useMemo(() => {
    const totalNominal = parsedPreview.reduce((acc, r) => acc + r.totalFaktur, 0);
    const compliantCount = parsedPreview.filter(
      r => r.statusFaktur === 'SEBELUM' || r.statusFaktur === 'SESUAI'
    ).length;
    const lateCount = parsedPreview.filter(
      r => r.statusFaktur === 'SETELAH' || r.statusFaktur === 'BELUM / MACET'
    ).length;
    return { totalNominal, compliantCount, lateCount };
  }, [parsedPreview]);

  const renderStatusBadge = (status: PaymentStatusFaktur, umurJtHari: number) => {
    if (status === 'SEBELUM') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3" />
          SEBELUM ({umurJtHari}h)
        </span>
      );
    }
    if (status === 'SESUAI') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-semibold whitespace-nowrap">
          <ShieldCheck className="w-3 h-3" />
          SESUAI (0h)
        </span>
      );
    }
    if (status === 'SETELAH') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold whitespace-nowrap">
          <Clock className="w-3 h-3" />
          SETELAH (+{umurJtHari}h)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-semibold whitespace-nowrap">
        <AlertTriangle className="w-3 h-3" />
        BELUM / MACET ({umurJtHari >= 0 ? `+${umurJtHari}` : umurJtHari}h)
      </span>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-6 space-y-5">
      {/* Header Ringkas */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-none px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Piutang Macet
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Analisa umur jatuh tempo, klasifikasi Net Pelanggan, dan persentase kepatuhan pembayaran faktur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition"
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>Template Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            <span>Export Excel</span>
          </button>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-blue-600' : 'text-slate-500'}`} />
            <span>Segarkan</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setParseError(null);
              setIsUploadOpen(true);
            }}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Excel</span>
          </button>
        </div>
      </div>

      {/* Bar Filter & Pencarian Menyatu */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {/* Period Month */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              <span>Periode Bulan</span>
            </label>
            <select
              value={selectedPeriodMonth}
              onChange={(e) => setSelectedPeriodMonth(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600"
            >
              <option value="all">Semua Periode</option>
              {availablePeriods.map(pm => (
                <option key={pm} value={pm}>
                  {formatPeriodMonthLabel(pm)} ({pm})
                </option>
              ))}
            </select>
          </div>

          {/* Specific Date */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              <span>Tanggal Rekap</span>
            </label>
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={selectedPeriodDate}
                onChange={(e) => setSelectedPeriodDate(e.target.value)}
                className="w-full h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600"
              />
              {selectedPeriodDate && (
                <button
                  type="button"
                  onClick={() => setSelectedPeriodDate('')}
                  title="Reset filter tanggal rekap"
                  className="h-9 px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Net Pelanggan */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Filter className="w-3 h-3" />
              <span>Net Pelanggan</span>
            </label>
            <select
              value={selectedNetCategory}
              onChange={(e) => setSelectedNetCategory(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600"
            >
              <option value="all">Semua Syarat Net</option>
              {netCategoryOptions.map(cat => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Status Pembayaran */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Clock className="w-3 h-3" />
              <span>Status Jatuh Tempo</span>
            </label>
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600"
            >
              <option value="all">Semua Status</option>
              <option value="SEBELUM">SEBELUM (Lebih Cepat)</option>
              <option value="SESUAI">SESUAI (Tepat Waktu)</option>
              <option value="SETELAH">SETELAH (Terlambat)</option>
              <option value="BELUM / MACET">BELUM / MACET</option>
            </select>
          </div>

          {/* Quick Search */}
          <div className="space-y-1 lg:col-span-2">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Search className="w-3 h-3" />
              <span>Cari Pelanggan / No. Faktur</span>
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ketik nama pelanggan atau nomor faktur..."
                className="w-full h-9 pl-8 pr-8 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Period Snapshots Bar */}
        {availablePeriods.length > 0 && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 font-medium">Periode Tersimpan:</span>
            <button
              type="button"
              onClick={() => {
                setSelectedPeriodMonth('all');
                setSelectedPeriodDate('');
              }}
              className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                selectedPeriodMonth === 'all' && !selectedPeriodDate
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Semua Periode
            </button>
            {availablePeriods.slice(0, 8).map(pm => {
              const isSelected = selectedPeriodMonth === pm;
              return (
                <div
                  key={pm}
                  className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPeriodMonth(pm);
                      setSelectedPeriodDate('');
                    }}
                    className={`px-2.5 py-1 text-xs font-semibold cursor-pointer transition ${
                      isSelected ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {formatPeriodMonthLabel(pm)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletePeriodTarget(pm)}
                    title={`Hapus seluruh data periode ${formatPeriodMonthLabel(pm)}`}
                    className="px-1.5 py-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 border-l border-slate-200 cursor-pointer transition"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl shadow-none p-4 flex items-center justify-between gap-3 text-xs text-rose-700">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchRecords(true)}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-rose-200 hover:bg-rose-100 shadow-none cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* 4 Kartu Metrik Flat (Tanpa Ikon Dekoratif Sudut) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Total Faktur Dianalisa
          </span>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {analysisMetrics.totalCount.toLocaleString('id-ID')} Faktur
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {selectedPeriodMonth === 'all' ? 'Gabungan seluruh periode' : formatPeriodMonthLabel(selectedPeriodMonth)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Total Nominal Faktur
          </span>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {formatIdrCurrency(analysisMetrics.totalNominal)}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Pembayaran masuk: {formatIdrCurrency(analysisMetrics.totalPaid)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Kepatuhan Tepat / Lebih Cepat
          </span>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1.5">
            {formatDecimalId(analysisMetrics.compliant.pctCount, 2)}%
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {analysisMetrics.compliant.count.toLocaleString('id-ID')} faktur ({formatDecimalId(analysisMetrics.compliant.pctNominal, 2)}% nominal)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Lewat Jatuh Tempo / Macet
          </span>
          <div className="text-2xl font-bold font-mono tabular-nums text-rose-600 mt-1.5">
            {formatDecimalId(analysisMetrics.late.pctCount, 2)}%
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {analysisMetrics.late.count.toLocaleString('id-ID')} faktur · {formatIdrCurrency(analysisMetrics.late.nominal)}
          </p>
        </div>
      </div>

      {/* Hasil Analisa Pembayaran Piutang: 2 Tabel Rekap Side-by-Side + Kesimpulan Datar */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Table 1: NET PELANGGAN */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Tabel Rekap Net Pelanggan
                </h2>
                <p className="text-xs text-slate-500">
                  Klik baris syarat Net untuk memfilter rincian faktur.
                </p>
              </div>
              {selectedNetCategory !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedNetCategory('all')}
                  className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer shrink-0"
                >
                  Reset Net
                </button>
              )}
            </div>
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase">
                    <th className="py-2.5 px-4">Net Pelanggan</th>
                    <th className="py-2.5 px-3 text-right">Jumlah Faktur</th>
                    <th className="py-2.5 px-3 text-right">Persentase</th>
                    <th className="py-2.5 px-3 text-right">Nominal (Rp)</th>
                    <th className="py-2.5 px-4 text-right">Persentase</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {analysisMetrics.netRows.map(row => {
                    const isActive = selectedNetCategory === row.category;
                    return (
                      <tr
                        key={row.category}
                        onClick={() =>
                          setSelectedNetCategory(prev => (prev === row.category ? 'all' : row.category))
                        }
                        className={`cursor-pointer transition ${
                          isActive ? 'bg-blue-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-4 font-semibold text-slate-800 whitespace-nowrap">
                          {row.category}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.count.toLocaleString('id-ID')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatDecimalId(row.pctCount, 2)}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {formatIdrCurrency(row.nominal)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {formatDecimalId(row.pctNominal, 2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td className="py-2.5 px-4">TOTAL</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {analysisMetrics.totalCount.toLocaleString('id-ID')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {analysisMetrics.totalCount > 0 ? '100,00%' : '0,00%'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatIdrCurrency(analysisMetrics.totalNominal)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {analysisMetrics.totalNominal > 0 ? '100,00%' : '0,00%'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Table 2: FAKTUR TERBAYAR */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Tabel Rekap Faktur Terbayar
                </h2>
                <p className="text-xs text-slate-500">
                  Klik status untuk memfilter faktur berdasarkan ketepatan jatuh tempo.
                </p>
              </div>
              {selectedStatus !== 'all' && (
                <button
                  type="button"
                  onClick={() => setSelectedStatus('all')}
                  className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer shrink-0"
                >
                  Reset Status
                </button>
              )}
            </div>
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase">
                    <th className="py-2.5 px-4">Faktur Terbayar</th>
                    <th className="py-2.5 px-3 text-right">Jumlah Faktur</th>
                    <th className="py-2.5 px-3 text-right">Persentase</th>
                    <th className="py-2.5 px-3 text-right">Nominal (Rp)</th>
                    <th className="py-2.5 px-4 text-right">Persentase</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {analysisMetrics.statusRows.map(row => {
                    const isActive = selectedStatus === row.status;
                    const badgeClass =
                      row.status === 'SEBELUM'
                        ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                        : row.status === 'SESUAI'
                        ? 'text-blue-700 bg-blue-50 border-blue-200'
                        : row.status === 'SETELAH'
                        ? 'text-rose-700 bg-rose-50 border-rose-200'
                        : 'text-amber-700 bg-amber-50 border-amber-200';
                    return (
                      <tr
                        key={row.status}
                        onClick={() =>
                          setSelectedStatus(prev => (prev === row.status ? 'all' : row.status))
                        }
                        className={`cursor-pointer transition ${
                          isActive ? 'bg-blue-50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-lg border text-[11px] font-semibold ${badgeClass}`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.count.toLocaleString('id-ID')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {formatDecimalId(row.pctCount, 2)}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {formatIdrCurrency(row.nominal)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                          {formatDecimalId(row.pctNominal, 2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-900">
                    <td className="py-2.5 px-4">TOTAL</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {analysisMetrics.totalCount.toLocaleString('id-ID')}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {analysisMetrics.totalCount > 0 ? '100,00%' : '0,00%'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatIdrCurrency(analysisMetrics.totalNominal)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {analysisMetrics.totalNominal > 0 ? '100,00%' : '0,00%'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>

        {/* Kartu Kesimpulan Kepatuhan Jatuh Tempo (2 Panel Datar Sejajar Tanpa Kotak Bersarang) */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Kesimpulan Kepatuhan Jatuh Tempo
              </h3>
              <p className="text-xs text-slate-500">
                Ringkasan perbandingan faktur Sesuai Jatuh Tempo dengan faktur Lebih Dari Jatuh Tempo.
              </p>
            </div>
            <span className="text-xs font-mono font-semibold tabular-nums text-slate-500">
              Basis: {analysisMetrics.totalCount.toLocaleString('id-ID')} Faktur
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Panel Datar 1: SESUAI JATUH TEMPO */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 shadow-none">
              <div className="flex items-center justify-between pb-3 border-b border-emerald-200/70">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 uppercase tracking-wide">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  SESUAI JATUH TEMPO
                </span>
                <span className="text-[11px] font-semibold text-emerald-700">
                  SEBELUM + SESUAI
                </span>
              </div>

              <div className="divide-y divide-emerald-200/70">
                <div className="py-3 flex items-baseline justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-emerald-900">Persentase Faktur</div>
                    <div className="text-[11px] text-emerald-700 font-mono tabular-nums mt-0.5">
                      {analysisMetrics.compliant.count.toLocaleString('id-ID')} faktur
                    </div>
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                    {formatDecimalId(analysisMetrics.compliant.pctCount, 2)}%
                  </div>
                </div>

                <div className="pt-3 pb-1 flex items-baseline justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-emerald-900">Persentase Nominal</div>
                    <div className="text-[11px] text-emerald-700 font-mono tabular-nums mt-0.5">
                      {formatIdrCurrency(analysisMetrics.compliant.nominal)}
                    </div>
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
                    {formatDecimalId(analysisMetrics.compliant.pctNominal, 2)}%
                  </div>
                </div>
              </div>
            </div>

            {/* Panel Datar 2: LEBIH DARI JATUH TEMPO */}
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 shadow-none">
              <div className="flex items-center justify-between pb-3 border-b border-rose-200/70">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-800 uppercase tracking-wide">
                  <AlertTriangle className="w-4 h-4 text-rose-700" />
                  LEBIH DARI JATUH TEMPO
                </span>
                <span className="text-[11px] font-semibold text-rose-700">
                  SETELAH + BELUM / MACET
                </span>
              </div>

              <div className="divide-y divide-rose-200/70">
                <div className="py-3 flex items-baseline justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-rose-900">Persentase Faktur</div>
                    <div className="text-[11px] text-rose-700 font-mono tabular-nums mt-0.5">
                      {analysisMetrics.late.count.toLocaleString('id-ID')} faktur
                    </div>
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-rose-700">
                    {formatDecimalId(analysisMetrics.late.pctCount, 2)}%
                  </div>
                </div>

                <div className="pt-3 pb-1 flex items-baseline justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-rose-900">Persentase Nominal</div>
                    <div className="text-[11px] text-rose-700 font-mono tabular-nums mt-0.5">
                      {formatIdrCurrency(analysisMetrics.late.nominal)}
                    </div>
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-rose-700">
                    {formatDecimalId(analysisMetrics.late.pctNominal, 2)}%
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Detail Table Rincian Faktur */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden">
        <div className="px-4 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Rincian Data Faktur &amp; Umur Jatuh Tempo
            </h2>
            <p className="text-xs text-slate-500">
              Menampilkan {filteredRecords.length.toLocaleString('id-ID')} baris faktur sesuai filter aktif.
            </p>
          </div>
          {(selectedNetCategory !== 'all' || selectedStatus !== 'all' || searchQuery || selectedPeriodDate) && (
            <button
              type="button"
              onClick={() => {
                setSelectedNetCategory('all');
                setSelectedStatus('all');
                setSelectedPeriodDate('');
                setSearchQuery('');
              }}
              className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-700 shadow-none cursor-pointer"
            >
              Reset Filter Rincian
            </button>
          )}
        </div>

        {isLoading ? (
          <div className="p-12 text-center space-y-2">
            <Loader2 className="w-7 h-7 animate-spin text-blue-600 mx-auto" />
            <p className="text-xs font-medium text-slate-500">
              Memuat analisa pembayaran piutang dari server...
            </p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <FileSpreadsheet className="w-10 h-10 text-slate-400 mx-auto stroke-[1.5]" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                Belum Ada Data Analisa Piutang Macet
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                Unggah file Excel pembayaran faktur untuk menghitung umur jatuh tempo dan tingkat kepatuhan pelanggan.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 shadow-none cursor-pointer transition"
              >
                Template Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  setParseError(null);
                  setIsUploadOpen(true);
                }}
                className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-none cursor-pointer transition"
              >
                Upload Excel
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase">
                  <th className="py-2.5 px-4">Nama Pelanggan</th>
                  <th className="py-2.5 px-3">No. Faktur</th>
                  <th className="py-2.5 px-3">Tgl Faktur</th>
                  <th className="py-2.5 px-3">Net</th>
                  <th className="py-2.5 px-3">Jatuh Tempo</th>
                  <th className="py-2.5 px-3 text-right">Total Faktur</th>
                  <th className="py-2.5 px-3 text-right">Pembayaran</th>
                  <th className="py-2.5 px-3">Tgl Terima</th>
                  <th className="py-2.5 px-3 text-center">Umur JT / Status</th>
                  <th className="py-2.5 px-3 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredRecords.map(rec => (
                  <tr key={rec.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-semibold text-slate-900">
                      {rec.namaPelanggan}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                      {rec.noFaktur}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {formatShortWibDate(rec.tglFaktur)}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-semibold text-[11px]">
                        {rec.netCategory}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {formatShortWibDate(rec.jatuhTempo)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatIdrCurrency(rec.totalFaktur)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {rec.jumlahPembayaran > 0 ? formatIdrCurrency(rec.jumlahPembayaran) : '-'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {formatShortWibDate(rec.tglTerimaPayment)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {renderStatusBadge(rec.statusFaktur, rec.umurJtHari)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => void handleDeleteSingleRow(rec)}
                        title={`Hapus faktur ${rec.noFaktur}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Upload Excel Piutang Macet */}
      {isUploadOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !isUploading && setIsUploadOpen(false)}
        >
          <div
            className="w-full max-w-4xl bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <FileSpreadsheet className="w-5 h-5 text-blue-600 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Upload Excel Analisa Piutang Macet
                  </h3>
                  <p className="text-xs text-slate-500">
                    Menghitung otomatis Umur Jatuh Tempo (Hari) dan status SEBELUM / SESUAI / SETELAH / BELUM.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsUploadOpen(false)}
                disabled={isUploading}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 block">
                    1. Tanggal Periode / Bulan Rekap *
                  </label>
                  <input
                    type="date"
                    value={periodDateInput}
                    onChange={(e) => setPeriodDateInput(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                  />
                  <p className="text-[11px] text-slate-500">
                    Dikelompokkan ke periode:{' '}
                    <strong>{formatPeriodMonthLabel(periodDateInput.slice(0, 7))}</strong>
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 block">
                    2. Mode Penyimpanan *
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setUploadMode('append');
                        setConfirmOverwriteChecked(false);
                      }}
                      className={`h-10 px-3 rounded-lg border text-xs font-semibold cursor-pointer shadow-none transition ${
                        uploadMode === 'append'
                          ? 'bg-blue-600 border-blue-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Tambah Data (Merge)
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploadMode('replace')}
                      className={`h-10 px-3 rounded-lg border text-xs font-semibold cursor-pointer shadow-none transition ${
                        uploadMode === 'replace'
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Timpa Data (Replace)
                    </button>
                  </div>
                </div>
              </div>

              {uploadMode === 'replace' && (
                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmOverwriteChecked}
                    onChange={(e) => setConfirmOverwriteChecked(e.target.checked)}
                    className="mt-0.5 rounded border-rose-300"
                  />
                  <span>
                    <strong>Konfirmasi Timpa Data:</strong> Seluruh data Piutang Macet pada periode{' '}
                    <strong>{formatPeriodMonthLabel(periodDateInput.slice(0, 7))}</strong> akan dihapus dan digantikan dengan isi file ini.
                  </span>
                </label>
              )}

              <div className="border border-dashed border-slate-300 rounded-xl p-4 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-800">
                    3. Pilih File Excel (.xlsx, .xls, .csv)
                  </div>
                  <p className="text-xs text-slate-500">
                    {uploadFileName
                      ? `File terpilih: ${uploadFileName}`
                      : 'Kolom: Nama Pelanggan, No. Faktur, Tgl Faktur, Net Days Syarat Pelanggan, Jatuh Tempo, Total Faktur, Jumlah Pembayaran, Tgl Terima / Last Payment.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadTemplate}
                    className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 shadow-none whitespace-nowrap cursor-pointer"
                  >
                    Template Excel
                  </button>
                  <label className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Pilih File</span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleExcelFileSelected}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {parseError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {parsedPreview.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2.5 text-blue-900">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="w-4 h-4 text-blue-600" />
                      <span>
                        Pratinjau: {parsedPreview.length} faktur · Sesuai JT: {previewSummary.compliantCount} · Terlambat/Macet: {previewSummary.lateCount}
                      </span>
                    </div>
                    <span className="font-mono font-bold tabular-nums">
                      Total Faktur: {formatIdrCurrency(previewSummary.totalNominal)}
                    </span>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-64">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-500 text-[11px] font-semibold uppercase">
                        <tr>
                          <th className="py-2 px-3">Pelanggan</th>
                          <th className="py-2 px-3">No. Faktur</th>
                          <th className="py-2 px-3">Net</th>
                          <th className="py-2 px-3">Jatuh Tempo</th>
                          <th className="py-2 px-3 text-right">Total Faktur</th>
                          <th className="py-2 px-3">Tgl Terima</th>
                          <th className="py-2 px-3 text-center">Hasil Rumus Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {parsedPreview.slice(0, 50).map((row, i) => (
                          <tr key={`${row.noFaktur}-${i}`}>
                            <td className="py-1.5 px-3 font-semibold text-slate-900">{row.namaPelanggan}</td>
                            <td className="py-1.5 px-3 font-mono font-bold text-slate-900">{row.noFaktur}</td>
                            <td className="py-1.5 px-3 text-slate-700">{row.netCategory}</td>
                            <td className="py-1.5 px-3 font-mono text-slate-600">{row.jatuhTempo || '-'}</td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatIdrCurrency(row.totalFaktur)}
                            </td>
                            <td className="py-1.5 px-3 font-mono text-slate-600">
                              {row.tglTerimaPayment || '-'}
                            </td>
                            <td className="py-1.5 px-3 text-center">
                              {renderStatusBadge(row.statusFaktur, row.umurJtHari)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {parsedPreview.length > 50 && (
                    <p className="text-[11px] text-slate-500">
                      Menampilkan 50 dari {parsedPreview.length} baris pratinjau. Seluruh {parsedPreview.length} baris akan disimpan ke server.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsUploadOpen(false)}
                disabled={isUploading}
                className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 shadow-none cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmUpload()}
                disabled={parsedPreview.length === 0 || isUploading}
                className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white shadow-none inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                {isUploading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isUploading
                    ? 'Menyimpan...'
                    : `Simpan ${parsedPreview.length} Faktur (${uploadMode === 'replace' ? 'Timpa Data' : 'Tambah Data'})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Periode */}
      {deletePeriodTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !isDeleting && setDeletePeriodTarget(null)}
        >
          <div
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-none p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <Trash2 className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Hapus Periode {formatPeriodMonthLabel(deletePeriodTarget)}?
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Seluruh data analisa Piutang Macet pada periode ini akan dihapus permanen.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletePeriodTarget(null)}
                disabled={isDeleting}
                className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 shadow-none cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleDeletePeriod()}
                disabled={isDeleting}
                className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-none inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Hapus Periode</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
