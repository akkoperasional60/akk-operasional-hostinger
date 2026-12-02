import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  Filter,
  History,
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
  INDONESIAN_MONTHS,
  buildYearOptions,
  diffDaysIso,
  formatDecimalId,
  formatIdrCurrency,
  formatPeriodMonthLabel,
  formatShortWibDate,
  getTodayWibIso,
  getTodayWibYearMonth,
  parseAccountingNumber,
  parseExcelDateToIso
} from '../../utils/financeExcelUtils';
import { FinancePaginationBar, FinancePageSize } from './FinancePaginationBar';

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

export interface OverdueUploadHistoryEntry {
  periodMonth: string;
  invoiceCount: number;
  totalNominal: number;
  lastUploadedAt: string | null;
  uploadedBy: string | null;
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

const formatHistoryTimestamp = (iso?: string | null): string => {
  if (!iso) return '-';
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return '-';
  return dt.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

export const UmurPiutangPelangganPage: React.FC = () => {
  const { addNotification } = useToast();
  const todayWib = useMemo(() => getTodayWibIso(), []);
  const currentWibYm = useMemo(() => getTodayWibYearMonth(), []);

  const [records, setRecords] = useState<OverdueReceivableRecord[]>([]);
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([]);
  const [uploadHistory, setUploadHistory] = useState<OverdueUploadHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Monthly Filters & Pagination
  const [selectedFilterMonth, setSelectedFilterMonth] = useState<string>('all');
  const [selectedFilterYear, setSelectedFilterYear] = useState<string>('all');
  const [selectedNetCategory, setSelectedNetCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<FinancePageSize>(25);

  // Upload Excel Modal State (Monthly Period)
  const [isUploadOpen, setIsUploadOpen] = useState<boolean>(false);
  const [uploadMonth, setUploadMonth] = useState<string>(currentWibYm.month);
  const [uploadYear, setUploadYear] = useState<string>(currentWibYm.year);
  const [uploadMode, setUploadMode] = useState<UploadMode>('append');
  const [confirmOverwriteChecked, setConfirmOverwriteChecked] = useState<boolean>(false);
  const [uploadFileName, setUploadFileName] = useState<string>('');
  const [parsedPreview, setParsedPreview] = useState<ParsedOverduePreviewRow[]>([]);
  const [showPreviewPanel, setShowPreviewPanel] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewSectionRef = useRef<HTMLDivElement | null>(null);

  // Upload History Modal State
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);

  // Delete Period Modal State
  const [deletePeriodTarget, setDeletePeriodTarget] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const uploadPeriodMonth = `${uploadYear}-${uploadMonth}`;
  const yearOptions = useMemo(() => buildYearOptions(availablePeriods), [availablePeriods]);

  const activePeriodLabel = useMemo(() => {
    if (selectedFilterMonth === 'all' && selectedFilterYear === 'all') {
      return 'Semua Periode Bulan';
    }
    if (selectedFilterMonth !== 'all' && selectedFilterYear !== 'all') {
      return formatPeriodMonthLabel(`${selectedFilterYear}-${selectedFilterMonth}`);
    }
    if (selectedFilterMonth !== 'all') {
      const mLabel = INDONESIAN_MONTHS.find(m => m.value === selectedFilterMonth)?.label || selectedFilterMonth;
      return `Bulan ${mLabel} (Semua Tahun)`;
    }
    return `Tahun ${selectedFilterYear}`;
  }, [selectedFilterMonth, selectedFilterYear]);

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
      setUploadHistory(Array.isArray(json.uploadHistory) ? json.uploadHistory : []);
    } catch (err: any) {
      setLoadError(err?.message || 'Gagal memuat data analisa Umur Piutang Pelanggan dari server.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchRecords(true);
  }, [fetchRecords]);

  // Reset pagination to page 1 whenever filters or page size change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    selectedFilterMonth,
    selectedFilterYear,
    selectedNetCategory,
    selectedStatus,
    searchQuery,
    pageSize
  ]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await fetchRecords(false);
    setTimeout(() => setIsRefreshing(false), 300);
  };

  // Scoped records by Monthly Period (Bulan & Tahun)
  const periodScopedRecords = useMemo(() => {
    return records.filter(r => {
      const pm = r.periodMonth || String(r.periodDate || '').slice(0, 7);
      if (selectedFilterYear !== 'all' && !pm.startsWith(`${selectedFilterYear}-`)) return false;
      if (selectedFilterMonth !== 'all' && !pm.endsWith(`-${selectedFilterMonth}`)) return false;
      return true;
    });
  }, [records, selectedFilterMonth, selectedFilterYear]);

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

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(filteredRecords.length / pageSize)),
    [filteredRecords.length, pageSize]
  );

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedRecords = useMemo(() => {
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, currentPage, pageSize, totalPages]);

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
      { status: PaymentStatusFaktur; shortLabel: string; count: number; nominal: number }
    >([
      ['SEBELUM', { status: 'SEBELUM', shortLabel: 'SEBELUM', count: 0, nominal: 0 }],
      ['SESUAI', { status: 'SESUAI', shortLabel: 'SESUAI', count: 0, nominal: 0 }],
      ['SETELAH', { status: 'SETELAH', shortLabel: 'SETELAH', count: 0, nominal: 0 }],
      ['BELUM / MACET', { status: 'BELUM / MACET', shortLabel: 'BELUM', count: 0, nominal: 0 }]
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
          'Tidak ditemukan baris faktur yang valid. Pastikan kolom sesuai template Umur Piutang Pelanggan.'
        );
      }

      setParsedPreview(rows);
      setShowPreviewPanel(false);
    } catch (err: any) {
      setParsedPreview([]);
      setShowPreviewPanel(false);
      setParseError(err?.message || 'Gagal membaca file Excel.');
    }
  };

  const handlePreviewFirst = () => {
    if (parsedPreview.length === 0) {
      setParseError('Pilih file Excel (.xls, .xlsx, .csv) terlebih dahulu sebelum melihat pratinjau.');
      return;
    }
    setParseError(null);
    setShowPreviewPanel(true);
    setTimeout(() => {
      previewSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 50);
  };

  const handleConfirmUpload = async () => {
    if (parsedPreview.length === 0) return;
    if (uploadMode === 'replace' && !confirmOverwriteChecked) {
      const msg = `Centang konfirmasi untuk mengganti data bulan ${formatPeriodMonthLabel(uploadPeriodMonth)} terlebih dahulu.`;
      setParseError(msg);
      addNotification('sla_warning', 'Konfirmasi Diperlukan', msg);
      return;
    }

    setIsUploading(true);
    setParseError(null);
    try {
      const res = await fetchWithTimeout('/api/finance/overdue-receivables/import', {
        method: 'POST',
        credentials: 'include',
        headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          periodMonth: uploadPeriodMonth,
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
        'Analisa Umur Piutang Disimpan',
        `Berhasil menyimpan ${json.importedCount || parsedPreview.length} faktur untuk periode ${formatPeriodMonthLabel(uploadPeriodMonth)}.`
      );
      setIsUploadOpen(false);
      setParsedPreview([]);
      setShowPreviewPanel(false);
      setUploadFileName('');
      setConfirmOverwriteChecked(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedFilterMonth(uploadMonth);
      setSelectedFilterYear(uploadYear);
      await fetchRecords(false);
    } catch (err: any) {
      const msg = err?.message || 'Gagal menyimpan data analisa Umur Piutang Pelanggan.';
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
      await fetchRecords(false);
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
        'Periode Bulan Dihapus',
        `Seluruh data Umur Piutang periode ${formatPeriodMonthLabel(deletePeriodTarget)} berhasil dihapus.`
      );
      if (`${selectedFilterYear}-${selectedFilterMonth}` === deletePeriodTarget) {
        setSelectedFilterMonth('all');
        setSelectedFilterYear('all');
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
      ['TOKO MAJU JAYA', 'INV-2026-001', '01 Des 2026', 14, '15 Des 2026', 5000000, 5000000, '13 Des 2026'],
      ['CV BERKAH ABADI', 'INV-2026-002', '05 Des 2026', 7, '12 Des 2026', 3250000, 3250000, '12 Des 2026'],
      ['UD SUMBER REJEKI', 'INV-2026-003', '02 Des 2026', 30, '01 Jan 2027', 8400000, 8400000, '05 Jan 2027'],
      ['TOKO TUNAI MANDIRI', 'INV-2026-004', '10 Des 2026', 0, '10 Des 2026', 1750000, 0, '-']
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
    XLSX.utils.book_append_sheet(wb, ws, 'Template_Umur_Piutang');
    XLSX.writeFile(wb, `Template_Umur_Piutang_Pelanggan_${currentWibYm.periodMonth}.xlsx`);
  };

  const handleExportExcel = () => {
    if (analysisBaseRecords.length === 0) {
      addNotification('sla_warning', 'Data Kosong', 'Tidak ada data analisa umur piutang untuk diekspor.');
      return;
    }

    const aoa: any[][] = [
      ['HASIL ANALISA UMUR PIUTANG PELANGGAN — PT ANUGRAH KEMASAN KREATIF'],
      ['Periode Analisa', activePeriodLabel, '', 'Diekspor Pada', formatShortWibDate(todayWib)],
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
        r.shortLabel,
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
        'LEBIH DARI JATUH TEMPO (SETELAH + BELUM)',
        analysisMetrics.late.count,
        Number((analysisMetrics.late.pctCount / 100).toFixed(4)),
        Number(analysisMetrics.late.nominal.toFixed(2)),
        Number((analysisMetrics.late.pctNominal / 100).toFixed(4))
      ]
    ];

    const wsSummary = XLSX.utils.aoa_to_sheet(aoa);
    wsSummary['!cols'] = [{ wch: 44 }, { wch: 16 }, { wch: 20 }, { wch: 22 }, { wch: 22 }];

    const netStartRow = 6;
    const netEndRow = netStartRow + analysisMetrics.netRows.length;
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
      'Bulan Data': formatPeriodMonthLabel(r.periodMonth),
      'Nama Pelanggan': r.namaPelanggan,
      'No. Faktur': r.noFaktur,
      'Tgl Faktur': r.tglFaktur || '-',
      'Net Days': r.netDays,
      'Net Pelanggan': r.netCategory,
      'Jatuh Tempo': r.jatuhTempo || '-',
      'Total Faktur': Number(Number(r.totalFaktur || 0).toFixed(2)),
      'Jumlah Pembayaran': Number(Number(r.jumlahPembayaran || 0).toFixed(2)),
      'Tgl Terima / Last Payment': r.tglTerimaPayment || '-',
      Status: r.statusFaktur === 'BELUM / MACET' ? 'BELUM' : r.statusFaktur
    }));
    const wsDetail = XLSX.utils.json_to_sheet(detailRows);
    wsDetail['!cols'] = [
      { wch: 16 },
      { wch: 28 },
      { wch: 18 },
      { wch: 12 },
      { wch: 10 },
      { wch: 14 },
      { wch: 12 },
      { wch: 18 },
      { wch: 18 },
      { wch: 22 },
      { wch: 14 }
    ];
    for (let r = 2; r <= detailRows.length + 1; r++) {
      const hCell = wsDetail[`H${r}`];
      const iCell = wsDetail[`I${r}`];
      if (hCell) hCell.z = '#,##0.00';
      if (iCell) iCell.z = '#,##0.00';
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Analisa_Umur_Piutang');
    XLSX.utils.book_append_sheet(wb, wsDetail, 'Rincian_Faktur');
    const suffix =
      selectedFilterMonth !== 'all' && selectedFilterYear !== 'all'
        ? `${selectedFilterYear}-${selectedFilterMonth}`
        : todayWib;
    XLSX.writeFile(wb, `Umur_Piutang_Pelanggan_${suffix}.xlsx`);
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

  const applyPeriodMonthFilter = (ym: string) => {
    const [y, m] = ym.split('-');
    if (y && m) {
      setSelectedFilterYear(y);
      setSelectedFilterMonth(m);
    }
  };

  const renderStatusBadge = (status: PaymentStatusFaktur) => {
    if (status === 'SEBELUM') {
      return (
        <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3" />
          <span>SEBELUM</span>
        </span>
      );
    }
    if (status === 'SESUAI') {
      return (
        <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-[11px] font-semibold whitespace-nowrap">
          <ShieldCheck className="w-3 h-3" />
          <span>SESUAI</span>
        </span>
      );
    }
    if (status === 'SETELAH') {
      return (
        <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold whitespace-nowrap">
          <Clock className="w-3 h-3" />
          <span>SETELAH</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-[11px] font-semibold whitespace-nowrap">
        <AlertTriangle className="w-3 h-3" />
        <span>BELUM</span>
      </span>
    );
  };

  const hasActiveFilter =
    selectedFilterMonth !== 'all' ||
    selectedFilterYear !== 'all' ||
    selectedNetCategory !== 'all' ||
    selectedStatus !== 'all' ||
    Boolean(searchQuery);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-6 space-y-5">
      {/* Header Ringkas dengan Breadcrumb */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-none px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="min-w-0">
          <div className="text-xs font-medium text-slate-500 mb-1">
            Keuangan <span aria-hidden="true">/</span>{' '}
            <span className="text-slate-700 font-semibold">Umur Piutang Pelanggan</span>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Umur Piutang Pelanggan
            </h1>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold shadow-none">
              {activePeriodLabel}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Analisa umur jatuh tempo, klasifikasi Net Pelanggan, dan persentase kepatuhan pembayaran faktur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>Lihat Riwayat Upload</span>
          </button>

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

      {/* Bar Filter Periode Bulanan & Pencarian Menyatu */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {/* Bulan Data */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              <span>Bulan Data</span>
            </label>
            <select
              value={selectedFilterMonth}
              onChange={(e) => setSelectedFilterMonth(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Bulan</option>
              {INDONESIAN_MONTHS.map(m => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          {/* Tahun */}
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Calendar className="w-3 h-3" />
              <span>Tahun</span>
            </label>
            <div className="flex items-center gap-1.5">
              <select
                value={selectedFilterYear}
                onChange={(e) => setSelectedFilterYear(e.target.value)}
                className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
              >
                <option value="all">Semua Tahun</option>
                {yearOptions.map(y => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setSelectedFilterMonth(currentWibYm.month);
                  setSelectedFilterYear(currentWibYm.year);
                }}
                className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer shrink-0"
              >
                Bulan Ini
              </button>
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
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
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
              className="w-full h-9 px-3 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Status</option>
              <option value="SEBELUM">SEBELUM (Lebih Cepat)</option>
              <option value="SESUAI">SESUAI (Tepat Waktu)</option>
              <option value="SETELAH">SETELAH (Terlambat)</option>
              <option value="BELUM / MACET">BELUM (Belum Ada Pembayaran)</option>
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
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-500 font-medium">Bulan Tersimpan:</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedFilterMonth('all');
                  setSelectedFilterYear('all');
                }}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                  selectedFilterMonth === 'all' && selectedFilterYear === 'all'
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                Semua Bulan
              </button>
              {availablePeriods.slice(0, 8).map(pm => {
                const isSelected =
                  selectedFilterYear !== 'all' &&
                  selectedFilterMonth !== 'all' &&
                  `${selectedFilterYear}-${selectedFilterMonth}` === pm;
                return (
                  <div
                    key={pm}
                    className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => applyPeriodMonthFilter(pm)}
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

            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setSelectedFilterMonth('all');
                  setSelectedFilterYear('all');
                  setSelectedNetCategory('all');
                  setSelectedStatus('all');
                  setSearchQuery('');
                }}
                className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer transition"
              >
                Reset Filter
              </button>
            )}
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
            {activePeriodLabel}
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
            Lewat Jatuh Tempo / Belum Bayar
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
                          {renderStatusBadge(row.status)}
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
                  SETELAH + BELUM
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

      {/* Detail Table Rincian Faktur dengan Pagination */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden">
        <div className="px-4 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Rincian Data Faktur &amp; Umur Jatuh Tempo
            </h2>
            <p className="text-xs text-slate-500">
              Total {filteredRecords.length.toLocaleString('id-ID')} faktur ({activePeriodLabel}).
            </p>
          </div>
          {(selectedNetCategory !== 'all' || selectedStatus !== 'all' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setSelectedNetCategory('all');
                setSelectedStatus('all');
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
              Memuat analisa umur piutang pelanggan dari server...
            </p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <FileSpreadsheet className="w-10 h-10 text-slate-400 mx-auto stroke-[1.5]" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                Belum Ada Data Umur Piutang Pelanggan
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                Unggah file Excel pembayaran faktur per bulan data untuk menghitung umur jatuh tempo dan tingkat kepatuhan pelanggan.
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
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1020px] text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase">
                    <th className="py-2.5 px-4 text-left">Nama Pelanggan</th>
                    <th className="py-2.5 px-3 text-center">Bulan Data</th>
                    <th className="py-2.5 px-3 text-left">No. Faktur</th>
                    <th className="py-2.5 px-3 text-center">Tgl Faktur</th>
                    <th className="py-2.5 px-3 text-center">Net</th>
                    <th className="py-2.5 px-3 text-center">Jatuh Tempo</th>
                    <th className="py-2.5 px-3 text-right">Total Faktur</th>
                    <th className="py-2.5 px-3 text-right">Pembayaran</th>
                    <th className="py-2.5 px-3 text-center">Tgl Terima</th>
                    <th className="py-2.5 px-3 text-center">Umur JT / Status</th>
                    <th className="py-2.5 px-3 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {paginatedRecords.map(rec => (
                    <tr key={rec.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-semibold text-slate-900">
                        {rec.namaPelanggan}
                      </td>
                      <td className="py-2.5 px-3 text-center text-slate-600 font-medium whitespace-nowrap">
                        {formatPeriodMonthLabel(rec.periodMonth)}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                        {rec.noFaktur}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-slate-600 whitespace-nowrap">
                        {formatShortWibDate(rec.tglFaktur)}
                      </td>
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-semibold text-[11px]">
                          {rec.netCategory}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-slate-700 whitespace-nowrap">
                        {formatShortWibDate(rec.jatuhTempo)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatIdrCurrency(rec.totalFaktur)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {rec.jumlahPembayaran > 0 ? formatIdrCurrency(rec.jumlahPembayaran) : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-slate-600 whitespace-nowrap">
                        {formatShortWibDate(rec.tglTerimaPayment)}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {renderStatusBadge(rec.statusFaktur)}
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

            <FinancePaginationBar
              totalItems={filteredRecords.length}
              currentPage={currentPage}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setCurrentPage(1);
              }}
              itemLabel="faktur"
            />
          </>
        )}
      </div>

      {/* Modal Upload Excel Bulanan Umur Piutang Pelanggan */}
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
                    Upload Excel Analisa Umur Piutang Pelanggan
                  </h3>
                  <p className="text-xs text-slate-500">
                    Menghitung otomatis klasifikasi Net Pelanggan dan status SEBELUM / SESUAI / SETELAH / BELUM per Bulan Data.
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

            <div className="p-5 space-y-5 overflow-y-auto">
              {/* 1. PERIODE BULAN DATA */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    1. Periode Bulan Data *
                  </label>
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold">
                    Target: {formatPeriodMonthLabel(uploadPeriodMonth)} ({uploadPeriodMonth})
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                      BULAN DATA
                    </label>
                    <select
                      value={uploadMonth}
                      onChange={(e) => setUploadMonth(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
                    >
                      {INDONESIAN_MONTHS.map(m => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                      TAHUN
                    </label>
                    <select
                      value={uploadYear}
                      onChange={(e) => setUploadYear(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-slate-50 border border-slate-200 text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
                    >
                      {yearOptions.map(y => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* 2. MODE IMPORT (2 Kartu Pilihan Radio) */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                  2. Mode Import *
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Kartu 1: Tambahkan data */}
                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition shadow-none ${
                      uploadMode === 'append'
                        ? 'border-blue-600 bg-white'
                        : 'border-slate-200 bg-slate-50/70 hover:bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="overdue-import-mode"
                      value="append"
                      checked={uploadMode === 'append'}
                      onChange={() => {
                        setUploadMode('append');
                        setConfirmOverwriteChecked(false);
                      }}
                      className="mt-1 w-4 h-4 accent-blue-600 cursor-pointer shrink-0"
                    />
                    <div className="space-y-0.5">
                      <div className="text-sm font-bold text-slate-900">Tambahkan data</div>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Data bulan yang sama tidak dihapus. Faktur baru ditambahkan dan faktur yang sudah ada pada bulan terpilih diperbarui.
                      </p>
                    </div>
                  </label>

                  {/* Kartu 2: Ganti data bulan ini */}
                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition shadow-none ${
                      uploadMode === 'replace'
                        ? 'border-amber-300 bg-amber-50/60'
                        : 'border-slate-200 bg-slate-50/70 hover:bg-amber-50/30'
                    }`}
                  >
                    <input
                      type="radio"
                      name="overdue-import-mode"
                      value="replace"
                      checked={uploadMode === 'replace'}
                      onChange={() => setUploadMode('replace')}
                      className="mt-1 w-4 h-4 accent-amber-600 cursor-pointer shrink-0"
                    />
                    <div className="space-y-0.5">
                      <div className="text-sm font-bold text-slate-900">Ganti data bulan ini</div>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        Hanya data pada periode bulan terpilih yang diganti dengan isi file Excel baru.
                      </p>
                    </div>
                  </label>
                </div>

                {uploadMode === 'replace' && (
                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmOverwriteChecked}
                      onChange={(e) => setConfirmOverwriteChecked(e.target.checked)}
                      className="mt-0.5 rounded border-amber-300 accent-amber-600"
                    />
                    <span>
                      <strong>Konfirmasi Ganti Data Bulan Ini:</strong> Seluruh data Umur Piutang Pelanggan periode{' '}
                      <strong>{formatPeriodMonthLabel(uploadPeriodMonth)}</strong> akan digantikan dengan isi file Excel ini.
                    </span>
                  </label>
                )}
              </div>

              {/* 3. Pilih File Excel + Aksi Preview Dulu & Lihat Riwayat Upload */}
              <div className="space-y-3">
                <div className="border border-dashed border-slate-300 rounded-xl p-4 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-slate-800">
                      3. Pilih File Excel (.xlsx, .xls, .csv)
                    </div>
                    <p className="text-xs text-slate-500">
                      {uploadFileName
                        ? `File terpilih: ${uploadFileName} (${parsedPreview.length} baris faktur siap)`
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

                {/* Tombol Preview Dulu & Lihat Riwayat Upload */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handlePreviewFirst}
                      className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 shadow-none inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <Eye className="w-3.5 h-3.5 text-blue-600" />
                      <span>Preview Dulu</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsHistoryOpen(true)}
                      className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 shadow-none inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <History className="w-3.5 h-3.5 text-slate-500" />
                      <span>Lihat Riwayat Upload</span>
                    </button>
                  </div>

                  {parsedPreview.length > 0 && !showPreviewPanel && (
                    <span className="text-xs font-medium text-emerald-700">
                      {parsedPreview.length} baris siap disimpan ke {formatPeriodMonthLabel(uploadPeriodMonth)}
                    </span>
                  )}
                </div>
              </div>

              {parseError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Panel Pratinjau Hasil Excel */}
              {showPreviewPanel && parsedPreview.length > 0 && (
                <div ref={previewSectionRef} className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2.5 text-blue-900">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>
                        Pratinjau Bulan Data {formatPeriodMonthLabel(uploadPeriodMonth)}: {parsedPreview.length} faktur · Sesuai JT: {previewSummary.compliantCount} · Terlambat/Belum: {previewSummary.lateCount}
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
                          <th className="py-2 px-3 text-center">Net</th>
                          <th className="py-2 px-3 text-center">Jatuh Tempo</th>
                          <th className="py-2 px-3 text-right">Total Faktur</th>
                          <th className="py-2 px-3 text-center">Tgl Terima</th>
                          <th className="py-2 px-3 text-center">Hasil Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {parsedPreview.slice(0, 50).map((row, i) => (
                          <tr key={`${row.noFaktur}-${i}`}>
                            <td className="py-1.5 px-3 font-semibold text-slate-900">{row.namaPelanggan}</td>
                            <td className="py-1.5 px-3 font-mono font-bold text-slate-900">{row.noFaktur}</td>
                            <td className="py-1.5 px-3 text-center text-slate-700">{row.netCategory}</td>
                            <td className="py-1.5 px-3 text-center font-mono text-slate-600">{row.jatuhTempo || '-'}</td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatIdrCurrency(row.totalFaktur)}
                            </td>
                            <td className="py-1.5 px-3 text-center font-mono text-slate-600">
                              {row.tglTerimaPayment || '-'}
                            </td>
                            <td className="py-1.5 px-3 text-center">
                              {renderStatusBadge(row.statusFaktur)}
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
                    : `Simpan ${parsedPreview.length} Faktur (${formatPeriodMonthLabel(uploadPeriodMonth)})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Lihat Riwayat Upload per Bulan Data */}
      {isHistoryOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setIsHistoryOpen(false)}
        >
          <div
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <History className="w-5 h-5 text-blue-600 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Riwayat Upload Analisa Umur Piutang Pelanggan
                  </h3>
                  <p className="text-xs text-slate-500">
                    Ringkasan data tersimpan berdasarkan periode Bulan Data di database server.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsHistoryOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              {uploadHistory.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto stroke-[1.5]" />
                  <p className="text-xs font-medium text-slate-500">
                    Belum ada riwayat unggahan analisa Umur Piutang Pelanggan.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase">
                      <tr>
                        <th className="py-2.5 px-3">Bulan Data</th>
                        <th className="py-2.5 px-3 text-right">Jml Faktur</th>
                        <th className="py-2.5 px-3 text-right">Total Faktur</th>
                        <th className="py-2.5 px-3">Diunggah Oleh</th>
                        <th className="py-2.5 px-3">Terakhir Update</th>
                        <th className="py-2.5 px-3 text-center">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {uploadHistory.map(item => (
                        <tr key={item.periodMonth} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                            {formatPeriodMonthLabel(item.periodMonth)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {item.invoiceCount.toLocaleString('id-ID')}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                            {formatIdrCurrency(item.totalNominal)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {item.uploadedBy || '-'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                            {formatHistoryTimestamp(item.lastUploadedAt)}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  applyPeriodMonthFilter(item.periodMonth);
                                  setIsHistoryOpen(false);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 text-[11px] font-semibold cursor-pointer"
                              >
                                Tampilkan
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeletePeriodTarget(item.periodMonth)}
                                title={`Hapus bulan ${formatPeriodMonthLabel(item.periodMonth)}`}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setIsHistoryOpen(false)}
                className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 shadow-none cursor-pointer"
              >
                Tutup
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
                  Seluruh data analisa Umur Piutang Pelanggan pada bulan ini akan dihapus permanen dari database server.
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
                <span>Hapus Bulan Ini</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
