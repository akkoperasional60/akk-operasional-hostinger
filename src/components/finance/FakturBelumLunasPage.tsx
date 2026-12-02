import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  History,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X
} from 'lucide-react';
import { logisticsStore } from '../../services/store';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { useToast } from '../../context/ToastContext';
import {
  INDONESIAN_MONTHS,
  buildYearOptions,
  diffDaysIso,
  formatIdrCurrency,
  formatPeriodMonthLabel,
  formatShortWibDate,
  getTodayWibIso,
  getTodayWibYearMonth,
  parseAccountingNumber,
  parseExcelDateToIso
} from '../../utils/financeExcelUtils';
import { FinancePaginationBar, FinancePageSize } from './FinancePaginationBar';

export interface UnpaidInvoiceRecord {
  id: string;
  periodMonth: string;
  uploadDate: string;
  namaKota: string;
  namaPelanggan: string;
  noFaktur: string;
  tglFaktur: string | null;
  jatuhTempo: string | null;
  nilaiFaktur: number;
  jumlahRetur: number;
  terutang: number;
  limitPelanggan: number;
  keterangan: string;
  namaPenjual: string;
  uploadedBy?: string | null;
}

export interface UploadHistoryEntry {
  periodMonth: string;
  invoiceCount: number;
  totalNominal: number;
  lastUploadedAt: string | null;
  uploadedBy: string | null;
}

type OverdueStatusFilter = 'all' | 'overdue' | 'current';
type UploadMode = 'append' | 'replace';

interface ParsedPreviewRow {
  namaKota: string;
  namaPelanggan: string;
  noFaktur: string;
  tglFaktur: string | null;
  jatuhTempo: string | null;
  nilaiFaktur: number;
  jumlahRetur: number;
  terutang: number;
  limitPelanggan: number;
  keterangan: string;
  namaPenjual: string;
}

const normalizeHeaderText = (v: unknown): string =>
  String(v ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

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

export const FakturBelumLunasPage: React.FC = () => {
  const { addNotification } = useToast();
  const todayWib = useMemo(() => getTodayWibIso(), []);
  const currentWibYm = useMemo(() => getTodayWibYearMonth(), []);

  const [invoices, setInvoices] = useState<UnpaidInvoiceRecord[]>([]);
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([]);
  const [uploadHistory, setUploadHistory] = useState<UploadHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Monthly Filters
  const [selectedFilterMonth, setSelectedFilterMonth] = useState<string>('all');
  const [selectedFilterYear, setSelectedFilterYear] = useState<string>('all');
  const [selectedKota, setSelectedKota] = useState<string>('all');
  const [selectedPenjual, setSelectedPenjual] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<OverdueStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [collapsedCustomers, setCollapsedCustomers] = useState<Record<string, boolean>>({});
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<FinancePageSize>(25);

  // Upload Excel Modal State (Monthly Period)
  const [isUploadOpen, setIsUploadOpen] = useState<boolean>(false);
  const [uploadMonth, setUploadMonth] = useState<string>(currentWibYm.month);
  const [uploadYear, setUploadYear] = useState<string>(currentWibYm.year);
  const [uploadMode, setUploadMode] = useState<UploadMode>('append');
  const [confirmOverwriteChecked, setConfirmOverwriteChecked] = useState<boolean>(false);
  const [uploadFileName, setUploadFileName] = useState<string>('');
  const [parsedPreview, setParsedPreview] = useState<ParsedPreviewRow[]>([]);
  const [showPreviewPanel, setShowPreviewPanel] = useState<boolean>(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewSectionRef = useRef<HTMLDivElement | null>(null);

  // Upload History Modal State
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);

  // Delete month snapshot modal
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

  const fetchInvoices = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsLoading(true);
    setLoadError(null);
    try {
      const res = await fetchWithTimeout('/api/finance/unpaid-invoices', {
        method: 'GET',
        credentials: 'include',
        headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
        timeoutMs: 12000
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || `Gagal memuat data (${res.status})`);
      }
      const normalized: UnpaidInvoiceRecord[] = (Array.isArray(json.invoices) ? json.invoices : []).map(
        (inv: any) => ({
          ...inv,
          periodMonth:
            String(inv.periodMonth || '').slice(0, 7) ||
            String(inv.uploadDate || todayWib).slice(0, 7)
        })
      );
      setInvoices(normalized);
      setAvailablePeriods(
        Array.isArray(json.availablePeriods)
          ? json.availablePeriods
          : Array.from(new Set(normalized.map(r => r.periodMonth).filter(Boolean))).sort((a, b) =>
              b.localeCompare(a)
            )
      );
      setUploadHistory(Array.isArray(json.uploadHistory) ? json.uploadHistory : []);
    } catch (err: any) {
      setLoadError(err?.message || 'Gagal memuat data Faktur Belum Lunas dari server.');
    } finally {
      setIsLoading(false);
    }
  }, [todayWib]);

  useEffect(() => {
    void fetchInvoices(true);
  }, [fetchInvoices]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    selectedFilterMonth,
    selectedFilterYear,
    selectedKota,
    selectedPenjual,
    statusFilter,
    searchQuery,
    pageSize
  ]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await fetchInvoices(false);
    setTimeout(() => setIsRefreshing(false), 300);
  };

  // Distinct dropdown options
  const kotaOptions = useMemo(() => {
    const set = new Set<string>();
    invoices.forEach(inv => {
      if (inv.namaKota && inv.namaKota !== '-') set.add(inv.namaKota);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [invoices]);

  const penjualOptions = useMemo(() => {
    const set = new Set<string>();
    invoices.forEach(inv => {
      if (inv.namaPenjual && inv.namaPenjual !== '-') set.add(inv.namaPenjual);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID'));
  }, [invoices]);

  // Filtered invoices (by Monthly Period, Kota, Penjual, Status, Search)
  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return invoices.filter(inv => {
      const pm = inv.periodMonth || String(inv.uploadDate || '').slice(0, 7);
      if (selectedFilterYear !== 'all' && !pm.startsWith(`${selectedFilterYear}-`)) {
        return false;
      }
      if (selectedFilterMonth !== 'all' && !pm.endsWith(`-${selectedFilterMonth}`)) {
        return false;
      }
      if (selectedKota !== 'all' && inv.namaKota !== selectedKota) {
        return false;
      }
      if (selectedPenjual !== 'all' && inv.namaPenjual !== selectedPenjual) {
        return false;
      }
      if (statusFilter !== 'all') {
        const overdueDays = inv.jatuhTempo ? diffDaysIso(todayWib, inv.jatuhTempo) : 0;
        const isOverdue = Boolean(inv.jatuhTempo && overdueDays > 0);
        if (statusFilter === 'overdue' && !isOverdue) return false;
        if (statusFilter === 'current' && isOverdue) return false;
      }
      if (q) {
        const hay = `${inv.namaKota} ${inv.namaPelanggan} ${inv.noFaktur} ${inv.namaPenjual} ${inv.keterangan}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    invoices,
    selectedFilterMonth,
    selectedFilterYear,
    selectedKota,
    selectedPenjual,
    statusFilter,
    searchQuery,
    todayWib
  ]);

  // Grouped by Customer
  const customerSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        namaKota: string;
        namaPelanggan: string;
        limitPelanggan: number;
        totalTerutang: number;
        totalNilaiFaktur: number;
        totalRetur: number;
        overdueNominal: number;
        invoiceCount: number;
        invoices: UnpaidInvoiceRecord[];
      }
    >();

    for (const inv of filteredInvoices) {
      const key = `${inv.namaKota}::${inv.namaPelanggan}`;
      const existing = map.get(key) || {
        key,
        namaKota: inv.namaKota || '-',
        namaPelanggan: inv.namaPelanggan || '-',
        limitPelanggan: 0,
        totalTerutang: 0,
        totalNilaiFaktur: 0,
        totalRetur: 0,
        overdueNominal: 0,
        invoiceCount: 0,
        invoices: []
      };
      existing.totalTerutang += Number(inv.terutang || 0);
      existing.totalNilaiFaktur += Number(inv.nilaiFaktur || 0);
      existing.totalRetur += Number(inv.jumlahRetur || 0);
      existing.limitPelanggan = Math.max(existing.limitPelanggan, Number(inv.limitPelanggan || 0));
      const overdueDays = inv.jatuhTempo ? diffDaysIso(todayWib, inv.jatuhTempo) : 0;
      if (inv.jatuhTempo && overdueDays > 0) {
        existing.overdueNominal += Number(inv.terutang || 0);
      }
      existing.invoiceCount += 1;
      existing.invoices.push(inv);
      map.set(key, existing);
    }

    return Array.from(map.values()).sort((a, b) => b.totalTerutang - a.totalTerutang);
  }, [filteredInvoices, todayWib]);

  // 4 Key Metrics
  const dashboardMetrics = useMemo(() => {
    let totalTerutang = 0;
    let overdueNominal = 0;
    let overdueCount = 0;
    for (const inv of filteredInvoices) {
      totalTerutang += Number(inv.terutang || 0);
      const overdueDays = inv.jatuhTempo ? diffDaysIso(todayWib, inv.jatuhTempo) : 0;
      if (inv.jatuhTempo && overdueDays > 0) {
        overdueNominal += Number(inv.terutang || 0);
        overdueCount += 1;
      }
    }
    const overLimitCustomers = customerSummaries.filter(
      c => c.limitPelanggan > 0 && c.totalTerutang > c.limitPelanggan
    ).length;

    return {
      totalTerutang,
      totalInvoices: filteredInvoices.length,
      overdueNominal,
      overdueCount,
      overLimitCustomers
    };
  }, [filteredInvoices, customerSummaries, todayWib]);

  // Top 5 Pelanggan
  const top5Customers = useMemo(() => customerSummaries.slice(0, 5), [customerSummaries]);

  // Ringkasan per Kota & per Sales
  const kotaDistribution = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>();
    for (const inv of filteredInvoices) {
      const k = inv.namaKota || '-';
      const prev = map.get(k) || { name: k, total: 0, count: 0 };
      prev.total += Number(inv.terutang || 0);
      prev.count += 1;
      map.set(k, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredInvoices]);

  const salesDistribution = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>();
    for (const inv of filteredInvoices) {
      const s = inv.namaPenjual || '-';
      const prev = map.get(s) || { name: s, total: 0, count: 0 };
      prev.total += Number(inv.terutang || 0);
      prev.count += 1;
      map.set(s, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filteredInvoices]);

  // Grouped Ledger: Nama Kota -> Nama Pelanggan (full dataset ordering)
  const groupedLedgerByKota = useMemo(() => {
    const kotaMap = new Map<
      string,
      {
        namaKota: string;
        totalTerutangKota: number;
        totalInvoicesKota: number;
        customers: typeof customerSummaries;
      }
    >();
    for (const cust of customerSummaries) {
      const k = cust.namaKota || '-';
      const existing = kotaMap.get(k) || {
        namaKota: k,
        totalTerutangKota: 0,
        totalInvoicesKota: 0,
        customers: []
      };
      existing.totalTerutangKota += cust.totalTerutang;
      existing.totalInvoicesKota += cust.invoiceCount;
      existing.customers.push(cust);
      kotaMap.set(k, existing);
    }
    return Array.from(kotaMap.values()).sort((a, b) => b.totalTerutangKota - a.totalTerutangKota);
  }, [customerSummaries]);

  // Flattened invoices ordered by Kota -> Pelanggan so pagination keeps customer groups contiguous
  const orderedLedgerInvoices = useMemo(() => {
    const list: UnpaidInvoiceRecord[] = [];
    for (const kotaGrp of groupedLedgerByKota) {
      for (const cust of kotaGrp.customers) {
        for (const inv of cust.invoices) {
          list.push(inv);
        }
      }
    }
    return list;
  }, [groupedLedgerByKota]);

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(orderedLedgerInvoices.length / pageSize)),
    [orderedLedgerInvoices.length, pageSize]
  );

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedLedgerInvoices = useMemo(() => {
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const start = (safePage - 1) * pageSize;
    return orderedLedgerInvoices.slice(start, start + pageSize);
  }, [orderedLedgerInvoices, currentPage, pageSize, totalPages]);

  const paginatedLedgerByKota = useMemo(() => {
    const fullCustomerMap = new Map(customerSummaries.map(c => [c.key, c]));
    const fullKotaMap = new Map(groupedLedgerByKota.map(k => [k.namaKota, k]));

    const kotaMap = new Map<
      string,
      {
        namaKota: string;
        totalTerutangKota: number;
        totalInvoicesKota: number;
        customers: Array<{
          key: string;
          namaKota: string;
          namaPelanggan: string;
          limitPelanggan: number;
          totalTerutang: number;
          invoiceCount: number;
          invoices: UnpaidInvoiceRecord[];
        }>;
      }
    >();

    for (const inv of paginatedLedgerInvoices) {
      const k = inv.namaKota || '-';
      const custKey = `${inv.namaKota}::${inv.namaPelanggan}`;
      const fullKota = fullKotaMap.get(k);
      const fullCust = fullCustomerMap.get(custKey);

      let kotaEntry = kotaMap.get(k);
      if (!kotaEntry) {
        kotaEntry = {
          namaKota: k,
          totalTerutangKota: fullKota?.totalTerutangKota ?? 0,
          totalInvoicesKota: fullKota?.totalInvoicesKota ?? 0,
          customers: []
        };
        kotaMap.set(k, kotaEntry);
      }

      let custEntry = kotaEntry.customers.find(c => c.key === custKey);
      if (!custEntry) {
        custEntry = {
          key: custKey,
          namaKota: inv.namaKota || '-',
          namaPelanggan: inv.namaPelanggan || '-',
          limitPelanggan: fullCust?.limitPelanggan ?? Number(inv.limitPelanggan || 0),
          totalTerutang: fullCust?.totalTerutang ?? 0,
          invoiceCount: fullCust?.invoiceCount ?? 0,
          invoices: []
        };
        kotaEntry.customers.push(custEntry);
      }
      custEntry.invoices.push(inv);
    }

    return Array.from(kotaMap.values());
  }, [paginatedLedgerInvoices, customerSummaries, groupedLedgerByKota]);

  // 11-Column Excel Parser with Forward-Fill
  const handleExcelFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadFileName(file.name);
    setParseError(null);

    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const data = evt.target?.result;
        if (!data) throw new Error('File tidak dapat dibaca.');
        const wb = XLSX.read(data, { type: 'array' });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) throw new Error('Sheet Excel kosong.');
        const ws = wb.Sheets[sheetName];
        const rawRows = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });

        let headerRowIdx = -1;
        let colIdx = {
          kota: 0,
          pelanggan: 1,
          noFaktur: 2,
          tglFaktur: 3,
          jatuhTempo: 4,
          nilaiFaktur: 5,
          jumlahRetur: 6,
          terutang: 7,
          limitPelanggan: 8,
          keterangan: 9,
          namaPenjual: 10
        };

        for (let r = 0; r < Math.min(rawRows.length, 15); r++) {
          const row = rawRows[r];
          if (!Array.isArray(row)) continue;
          const normCells = row.map(normalizeHeaderText);
          const hasFaktur = normCells.some(c => c.includes('nofaktur') || c === 'faktur');
          const hasPelanggan = normCells.some(c => c.includes('pelanggan') || c.includes('customer'));
          if (hasFaktur && hasPelanggan) {
            headerRowIdx = r;
            const findCol = (preds: string[], fallback: number) => {
              const found = normCells.findIndex(c => preds.some(p => c.includes(p)));
              return found >= 0 ? found : fallback;
            };
            colIdx = {
              kota: findCol(['namakota', 'kota'], 0),
              pelanggan: findCol(['namapelanggan', 'pelanggan'], 1),
              noFaktur: findCol(['nofaktur', 'faktur'], 2),
              tglFaktur: findCol(['tglfaktur', 'tanggalfaktur'], 3),
              jatuhTempo: findCol(['jatuhtempo', 'tempo'], 4),
              nilaiFaktur: findCol(['nilaifaktur', 'totalfaktur'], 5),
              jumlahRetur: findCol(['jumlahretur', 'retur'], 6),
              terutang: findCol(['terutang', 'sisatagihan'], 7),
              limitPelanggan: findCol(['limitpelanggan', 'limit'], 8),
              keterangan: findCol(['keterangan', 'catatan'], 9),
              namaPenjual: findCol(['namapenjual', 'penjual', 'sales'], 10)
            };
            break;
          }
        }

        const startIdx = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;
        let lastKota = '';
        let lastPelanggan = '';
        let lastLimitPelanggan = 0;
        const parsed: ParsedPreviewRow[] = [];

        for (let i = startIdx; i < rawRows.length; i++) {
          const row = rawRows[i];
          if (!Array.isArray(row) || row.length === 0) continue;

          const rawKota = String(row[colIdx.kota] ?? '').trim();
          const rawPelanggan = String(row[colIdx.pelanggan] ?? '').trim();
          const rawNoFaktur = String(row[colIdx.noFaktur] ?? '').trim();

          const rowJoined = `${rawKota} ${rawPelanggan} ${rawNoFaktur}`.toLowerCase();
          if (
            rowJoined.includes('grand total') ||
            rowJoined.startsWith('total ') ||
            rowJoined.startsWith('subtotal')
          ) {
            continue;
          }

          if (rawKota) {
            lastKota = rawKota;
          }
          if (rawPelanggan) {
            if (rawPelanggan !== lastPelanggan) {
              lastLimitPelanggan = 0;
            }
            lastPelanggan = rawPelanggan;
          }

          if (!rawNoFaktur) continue;
          if (/^no\.?\s*faktur$/i.test(rawNoFaktur)) continue;

          const tglFaktur = parseExcelDateToIso(row[colIdx.tglFaktur]);
          const jatuhTempo = parseExcelDateToIso(row[colIdx.jatuhTempo]);
          const nilaiFaktur = parseAccountingNumber(row[colIdx.nilaiFaktur]);
          const jumlahRetur = parseAccountingNumber(row[colIdx.jumlahRetur]);
          const terutang = parseAccountingNumber(row[colIdx.terutang]);
          const rawLimit = parseAccountingNumber(row[colIdx.limitPelanggan]);
          if (rawLimit > 0) {
            lastLimitPelanggan = rawLimit;
          }
          const limitPelanggan = rawLimit > 0 ? rawLimit : lastLimitPelanggan;
          const keterangan = String(row[colIdx.keterangan] ?? '').trim();
          const namaPenjual = String(row[colIdx.namaPenjual] ?? '').trim() || '-';

          parsed.push({
            namaKota: lastKota || '-',
            namaPelanggan: lastPelanggan || 'Pelanggan Umum',
            noFaktur: rawNoFaktur,
            tglFaktur,
            jatuhTempo,
            nilaiFaktur,
            jumlahRetur,
            terutang,
            limitPelanggan,
            keterangan,
            namaPenjual
          });
        }

        if (parsed.length === 0) {
          throw new Error(
            'Tidak ditemukan baris faktur yang valid. Pastikan urutan 11 kolom sesuai template.'
          );
        }

        setParsedPreview(parsed);
        setShowPreviewPanel(false);
      } catch (err: any) {
        setParsedPreview([]);
        setShowPreviewPanel(false);
        setParseError(err?.message || 'Gagal memproses file Excel.');
      }
    };
    reader.readAsArrayBuffer(file);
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
    if (parsedPreview.length === 0 || isUploading) return;
    if (uploadMode === 'replace' && !confirmOverwriteChecked) {
      setParseError(
        `Centang konfirmasi untuk mengganti data bulan ${formatPeriodMonthLabel(uploadPeriodMonth)} terlebih dahulu.`
      );
      return;
    }
    setIsUploading(true);
    setParseError(null);
    try {
      const res = await fetchWithTimeout('/api/finance/unpaid-invoices/import', {
        method: 'POST',
        credentials: 'include',
        headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
        timeoutMs: 25000,
        body: JSON.stringify({
          periodMonth: uploadPeriodMonth,
          mode: uploadMode,
          rows: parsedPreview
        })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || `Gagal menyimpan unggahan (${res.status})`);
      }

      addNotification(
        'delivery',
        'Unggahan Faktur Belum Lunas Berhasil',
        `${json.importedCount || parsedPreview.length} faktur untuk periode ${formatPeriodMonthLabel(
          uploadPeriodMonth
        )} berhasil disimpan (${uploadMode === 'replace' ? 'Ganti data bulan ini' : 'Tambahkan data'}).`
      );
      setIsUploadOpen(false);
      setParsedPreview([]);
      setShowPreviewPanel(false);
      setUploadFileName('');
      setConfirmOverwriteChecked(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedFilterMonth(uploadMonth);
      setSelectedFilterYear(uploadYear);
      await fetchInvoices(false);
    } catch (err: any) {
      setParseError(err?.message || 'Gagal menyimpan data ke server.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteSingleInvoice = async (inv: UnpaidInvoiceRecord) => {
    try {
      const res = await fetchWithTimeout(`/api/finance/unpaid-invoices/${encodeURIComponent(inv.id)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
        timeoutMs: 10000
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || 'Gagal menghapus faktur.');
      }
      setInvoices(prev => prev.filter(r => r.id !== inv.id));
      addNotification('delivery', 'Faktur Dihapus', `Faktur ${inv.noFaktur} telah dihapus.`);
      await fetchInvoices(false);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menghapus', err?.message || 'Tidak dapat menghapus faktur.');
    }
  };

  const handleDeletePeriodSnapshot = async () => {
    if (!deletePeriodTarget || isDeleting) return;
    setIsDeleting(true);
    try {
      const res = await fetchWithTimeout(
        `/api/finance/unpaid-invoices?periodMonth=${encodeURIComponent(deletePeriodTarget)}`,
        {
          method: 'DELETE',
          credentials: 'include',
          headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
          timeoutMs: 12000
        }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || 'Gagal menghapus data periode bulan.');
      }
      addNotification(
        'delivery',
        'Periode Bulan Dihapus',
        `Seluruh data faktur periode ${formatPeriodMonthLabel(deletePeriodTarget)} telah dihapus.`
      );
      if (`${selectedFilterYear}-${selectedFilterMonth}` === deletePeriodTarget) {
        setSelectedFilterMonth('all');
        setSelectedFilterYear('all');
      }
      setDeletePeriodTarget(null);
      await fetchInvoices(false);
    } catch (err: any) {
      addNotification('sla_warning', 'Gagal Menghapus Periode', err?.message || 'Terjadi kesalahan server.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDownloadTemplate = () => {
    const sampleRows = [
      [
        'Nama Kota',
        'Nama Pelanggan',
        'No. Faktur',
        'Tgl Faktur',
        'Jatuh Tempo',
        'Nilai Faktur',
        'Jumlah Retur',
        'Terutang',
        'Limit Pelanggan',
        'Keterangan',
        'Nama Penjual'
      ],
      [
        'BANYUWANGI',
        'TOKO MAJU JAYA',
        'FJ01-1226-0011',
        '01 Des 2026',
        '15 Des 2026',
        12500000,
        0,
        12500000,
        25000000,
        'Tempo 14 Hari',
        'ANDI'
      ],
      [
        '',
        '',
        'FJ01-1226-0045',
        '05 Des 2026',
        '19 Des 2026',
        8500000,
        500000,
        8000000,
        '',
        'Potong Retur',
        'ANDI'
      ],
      [
        'JEMBER',
        'CV BERKAH KEMASAN',
        'FJ01-1226-0092',
        '02 Des 2026',
        '16 Des 2026',
        19200000,
        0,
        19200000,
        15000000,
        'Over Limit Kredit',
        'BUDI'
      ]
    ];
    const ws = XLSX.utils.aoa_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template_Faktur_Belum_Lunas');
    XLSX.writeFile(wb, `Template_Faktur_Belum_Lunas_${currentWibYm.periodMonth}.xlsx`);
  };

  const handleExportExcel = () => {
    if (filteredInvoices.length === 0) return;
    const rows = filteredInvoices.map(inv => ({
      'Bulan Data': formatPeriodMonthLabel(inv.periodMonth),
      'Nama Kota': inv.namaKota,
      'Nama Pelanggan': inv.namaPelanggan,
      'No. Faktur': inv.noFaktur,
      'Tgl Faktur': inv.tglFaktur || '-',
      'Jatuh Tempo': inv.jatuhTempo || '-',
      'Nilai Faktur': inv.nilaiFaktur,
      'Jumlah Retur': inv.jumlahRetur,
      Terutang: inv.terutang,
      'Limit Pelanggan': inv.limitPelanggan,
      Keterangan: inv.keterangan || '-',
      'Nama Penjual': inv.namaPenjual
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Faktur_Belum_Lunas');
    const suffix =
      selectedFilterMonth !== 'all' && selectedFilterYear !== 'all'
        ? `${selectedFilterYear}-${selectedFilterMonth}`
        : todayWib;
    XLSX.writeFile(wb, `Faktur_Belum_Lunas_${suffix}.xlsx`);
  };

  const previewSummary = useMemo(() => {
    const totalTerutang = parsedPreview.reduce((acc, r) => acc + r.terutang, 0);
    const cities = new Set(parsedPreview.map(r => r.namaKota)).size;
    const customers = new Set(parsedPreview.map(r => r.namaPelanggan)).size;
    return { totalTerutang, cities, customers };
  }, [parsedPreview]);

  const applyPeriodMonthFilter = (ym: string) => {
    const [y, m] = ym.split('-');
    if (y && m) {
      setSelectedFilterYear(y);
      setSelectedFilterMonth(m);
    }
  };

  const hasActiveFilter =
    selectedFilterMonth !== 'all' ||
    selectedFilterYear !== 'all' ||
    selectedKota !== 'all' ||
    selectedPenjual !== 'all' ||
    statusFilter !== 'all' ||
    Boolean(searchQuery);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-6 space-y-5">
      {/* Header Ringkas */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-none px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Faktur Belum Lunas
            </h1>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold shadow-none">
              {activePeriodLabel}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Monitoring piutang terbuka, batas limit kredit pelanggan, serta perbandingan laporan bulanan per kota dan penjual.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsHistoryOpen(true)}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition"
          >
            <History className="w-3.5 h-3.5 text-slate-500" />
            <span>Lihat Riwayat Upload</span>
          </button>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isRefreshing ? 'animate-spin text-blue-600' : ''}`} />
            <span>Segarkan</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredInvoices.length === 0}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 border border-slate-200 shadow-none inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            <span>Ekspor Excel</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsUploadOpen(true);
              setParseError(null);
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-center">
          {/* Pencarian */}
          <div className="relative lg:col-span-4">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari no. faktur, pelanggan, kota, atau penjual..."
              className="w-full h-9 pl-9 pr-8 rounded-lg bg-slate-50 border border-slate-200 text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-blue-600"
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

          {/* Filter Periode Bulan + Tahun */}
          <div className="lg:col-span-4 flex flex-wrap sm:flex-nowrap items-center gap-2">
            <select
              value={selectedFilterMonth}
              onChange={(e) => setSelectedFilterMonth(e.target.value)}
              aria-label="Filter Bulan Data"
              className="w-full sm:flex-1 h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Bulan</option>
              {INDONESIAN_MONTHS.map(m => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>

            <select
              value={selectedFilterYear}
              onChange={(e) => setSelectedFilterYear(e.target.value)}
              aria-label="Filter Tahun Data"
              className="w-full sm:w-28 h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Thn</option>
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
              className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
            >
              Bulan Ini
            </button>
          </div>

          {/* Dropdown Filter Operasional */}
          <div className="lg:col-span-4 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              value={selectedKota}
              onChange={(e) => setSelectedKota(e.target.value)}
              aria-label="Filter Nama Kota"
              className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Kota ({kotaOptions.length})</option>
              {kotaOptions.map(k => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>

            <select
              value={selectedPenjual}
              onChange={(e) => setSelectedPenjual(e.target.value)}
              aria-label="Filter Nama Penjual"
              className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Penjual ({penjualOptions.length})</option>
              {penjualOptions.map(p => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as OverdueStatusFilter)}
              aria-label="Filter Status Jatuh Tempo"
              className="h-9 px-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Status</option>
              <option value="overdue">Lewat Jatuh Tempo</option>
              <option value="current">Belum Jatuh Tempo</option>
            </select>
          </div>
        </div>

        {(availablePeriods.length > 0 || hasActiveFilter) && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {availablePeriods.length > 0 && (
                <>
                  <span className="text-slate-500 font-medium mr-1">Bulan Tersimpan:</span>
                  {availablePeriods.slice(0, 6).map(pm => {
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
                            isSelected
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {formatPeriodMonthLabel(pm)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletePeriodTarget(pm)}
                          title={`Hapus seluruh data bulan ${formatPeriodMonthLabel(pm)}`}
                          className="px-1.5 py-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 border-l border-slate-200 cursor-pointer transition"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setSelectedFilterMonth('all');
                  setSelectedFilterYear('all');
                  setSelectedKota('all');
                  setSelectedPenjual('all');
                  setStatusFilter('all');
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
        <div className="bg-rose-50 border border-rose-200 rounded-xl shadow-none p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-rose-700">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchInvoices(true)}
            className="rounded-lg px-3.5 py-2 text-xs font-semibold bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 cursor-pointer self-start sm:self-auto"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* 4 Kartu Metrik Flat */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Total Nominal Terutang
          </span>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5">
            {formatIdrCurrency(dashboardMetrics.totalTerutang)}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Dari {customerSummaries.length} pelanggan aktif
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Total Faktur Belum Lunas
          </span>
          <div className="text-2xl font-bold text-blue-600 font-mono tabular-nums mt-1.5">
            {dashboardMetrics.totalInvoices.toLocaleString('id-ID')}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Periode: {activePeriodLabel}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Nominal Lewat Jatuh Tempo
          </span>
          <div className="text-2xl font-bold text-rose-600 font-mono tabular-nums mt-1.5">
            {formatIdrCurrency(dashboardMetrics.overdueNominal)}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {dashboardMetrics.overdueCount} faktur melewati tanggal jatuh tempo
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Pelanggan Melebihi Limit
          </span>
          <div className="text-2xl font-bold text-amber-600 font-mono tabular-nums mt-1.5">
            {dashboardMetrics.overLimitCustomers}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Total terutang melampaui plafon kredit
          </p>
        </div>
      </div>

      {/* Mini Dashboard Analitik */}
      {!isLoading && filteredInvoices.length > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {/* Top 5 Pelanggan dengan Terutang Tertinggi */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4 space-y-3 xl:col-span-1">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Top 5 Terutang Tertinggi
                </h2>
              </div>
              <span className="text-xs font-medium text-slate-500">vs Limit</span>
            </div>

            <div className="divide-y divide-slate-100">
              {top5Customers.map((c, idx) => {
                const isOverLimit = c.limitPelanggan > 0 && c.totalTerutang > c.limitPelanggan;
                const pct =
                  c.limitPelanggan > 0
                    ? Math.min(100, Math.round((c.totalTerutang / c.limitPelanggan) * 100))
                    : 100;
                return (
                  <div key={c.key} className="py-3 first:pt-1 last:pb-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-lg bg-blue-600 text-white text-[11px] font-bold font-mono shrink-0">
                            {idx + 1}
                          </span>
                          <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {c.namaPelanggan}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2 pl-7">
                          <span>{c.namaKota}</span>
                          <span>·</span>
                          <span>{c.invoiceCount} faktur</span>
                        </div>
                      </div>
                      {isOverLimit && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold shrink-0">
                          <ShieldAlert className="w-3 h-3" />
                          <span>Melebihi Limit</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-xs font-mono tabular-nums pl-7">
                      <span className="font-bold text-slate-900">
                        {formatIdrCurrency(c.totalTerutang)}
                      </span>
                      <span className="text-slate-500">
                        Limit: {c.limitPelanggan > 0 ? formatIdrCurrency(c.limitPelanggan) : 'Tidak Diset'}
                      </span>
                    </div>

                    <div className="pl-7">
                      <div className="h-1.5 w-full rounded-lg bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-lg ${isOverLimit ? 'bg-rose-600' : 'bg-blue-600'}`}
                          style={{ width: `${c.limitPelanggan > 0 ? pct : 45}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Ringkasan Piutang per Kota & per Sales */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 xl:col-span-2">
            {/* Per Kota */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-blue-600" />
                  <h2 className="text-sm font-bold text-slate-900">
                    Piutang per Nama Kota
                  </h2>
                </div>
                <span className="text-xs font-medium text-slate-500">
                  {kotaDistribution.length} wilayah
                </span>
              </div>

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {kotaDistribution.map(item => {
                  const pct =
                    dashboardMetrics.totalTerutang > 0
                      ? Math.round((item.total / dashboardMetrics.totalTerutang) * 100)
                      : 0;
                  const isActive = selectedKota === item.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => setSelectedKota(isActive ? 'all' : item.name)}
                      className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer shadow-none ${
                        isActive
                          ? 'bg-blue-50 border-blue-200'
                          : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-900 truncate">{item.name}</span>
                        <span className="font-mono font-bold tabular-nums text-slate-900 shrink-0">
                          {formatIdrCurrency(item.total)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-0.5 mb-1.5">
                        <span>{item.count} faktur</span>
                        <span className="font-mono tabular-nums">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-lg bg-slate-200 overflow-hidden">
                        <div className="h-full bg-blue-600 rounded-lg" style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Per Sales (Nama Penjual) */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-none p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-blue-600" />
                  <h2 className="text-sm font-bold text-slate-900">
                    Piutang per Sales (Nama Penjual)
                  </h2>
                </div>
                <span className="text-xs font-medium text-slate-500">
                  {salesDistribution.length} penjual
                </span>
              </div>

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {salesDistribution.map(item => {
                  const pct =
                    dashboardMetrics.totalTerutang > 0
                      ? Math.round((item.total / dashboardMetrics.totalTerutang) * 100)
                      : 0;
                  const isActive = selectedPenjual === item.name;
                  return (
                    <button
                      key={item.name}
                      type="button"
                      onClick={() => setSelectedPenjual(isActive ? 'all' : item.name)}
                      className={`w-full text-left p-2.5 rounded-lg border transition cursor-pointer shadow-none ${
                        isActive
                          ? 'bg-blue-50 border-blue-200'
                          : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-900 truncate">{item.name}</span>
                        <span className="font-mono font-bold tabular-nums text-slate-900 shrink-0">
                          {formatIdrCurrency(item.total)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 mt-0.5 mb-1.5">
                        <span>{item.count} faktur</span>
                        <span className="font-mono tabular-nums">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-lg bg-slate-200 overflow-hidden">
                        <div className="h-full bg-emerald-600 rounded-lg" style={{ width: `${Math.max(4, pct)}%` }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Buku Besar / Tabel Faktur Belum Lunas Dikelompokkan per Kota & Pelanggan */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-12 flex items-center justify-center gap-2.5 text-sm font-medium text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Memuat buku besar Faktur Belum Lunas...</span>
        </div>
      ) : filteredInvoices.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-none p-12 text-center space-y-3">
          <FileSpreadsheet className="w-10 h-10 text-slate-400 mx-auto stroke-[1.5]" />
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900">
              Belum Ada Data Faktur Belum Lunas
            </h3>
            <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
              Unggah file Excel rekap faktur terbuka per bulan data untuk memantau tagihan pelanggan dan batas limit kredit.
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
        <div className="space-y-4">
          {paginatedLedgerByKota.map(kotaGrp => (
            <div
              key={kotaGrp.namaKota}
              className="bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden"
            >
              {/* Header Kota */}
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Building2 className="w-4 h-4 text-blue-600" />
                  <span className="text-sm font-bold text-slate-900">{kotaGrp.namaKota}</span>
                  <span className="text-xs font-medium text-slate-500">
                    · {kotaGrp.totalInvoicesKota.toLocaleString('id-ID')} faktur
                  </span>
                </div>
                <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                  Subtotal Kota: {formatIdrCurrency(kotaGrp.totalTerutangKota)}
                </div>
              </div>

              {/* Daftar Pelanggan dalam Kota */}
              <div className="divide-y divide-slate-200">
                {kotaGrp.customers.map(cust => {
                  const isCollapsed = Boolean(collapsedCustomers[cust.key]);
                  const isOverLimit =
                    cust.limitPelanggan > 0 && cust.totalTerutang > cust.limitPelanggan;
                  const sisaLimit = cust.limitPelanggan - cust.totalTerutang;

                  return (
                    <div key={cust.key}>
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedCustomers(prev => ({
                            ...prev,
                            [cust.key]: !prev[cust.key]
                          }))
                        }
                        className="w-full px-4 py-3 bg-white hover:bg-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-left cursor-pointer transition"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isCollapsed ? (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                          )}
                          <span className="text-sm font-bold text-slate-900 truncate">
                            {cust.namaPelanggan}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold shrink-0">
                            {cust.invoiceCount} faktur
                          </span>
                          {isOverLimit && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold shrink-0">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span>Melebihi Limit</span>
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums shrink-0 pl-6 lg:pl-0">
                          <div>
                            <span className="font-sans text-slate-500 mr-1">Subtotal Terutang:</span>
                            <strong className="text-slate-900">
                              {formatIdrCurrency(cust.totalTerutang)}
                            </strong>
                          </div>
                          <div>
                            <span className="font-sans text-slate-500 mr-1">Limit Kredit:</span>
                            <strong className="text-slate-700">
                              {cust.limitPelanggan > 0
                                ? formatIdrCurrency(cust.limitPelanggan)
                                : '-'}
                            </strong>
                          </div>
                          {cust.limitPelanggan > 0 && (
                            <div>
                              <span className="font-sans text-slate-500 mr-1">Sisa Limit:</span>
                              <strong className={sisaLimit < 0 ? 'text-rose-600' : 'text-emerald-700'}>
                                {formatIdrCurrency(sisaLimit)}
                              </strong>
                            </div>
                          )}
                        </div>
                      </button>

                      {!isCollapsed && (
                        <div className="overflow-x-auto border-t border-slate-100 bg-white">
                          <table className="table-fixed w-full min-w-[980px] text-xs border-collapse">
                            <colgroup>
                              <col className="w-[13%]" />
                              <col className="w-[9%]" />
                              <col className="w-[9%]" />
                              <col className="w-[16%]" />
                              <col className="w-[11%]" />
                              <col className="w-[10%]" />
                              <col className="w-[11%]" />
                              <col className="w-[10%]" />
                              <col className="w-[7%]" />
                              <col className="w-[4%]" />
                            </colgroup>
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase">
                                <th className="py-2.5 px-4 text-left">No. Faktur</th>
                                <th className="py-2.5 px-2 text-center">Bulan Data</th>
                                <th className="py-2.5 px-2 text-center">Tgl Faktur</th>
                                <th className="py-2.5 px-2 text-center">Jatuh Tempo</th>
                                <th className="py-2.5 px-3 text-right">Nilai Faktur</th>
                                <th className="py-2.5 px-3 text-right">Jumlah Retur</th>
                                <th className="py-2.5 px-3 text-right">Terutang</th>
                                <th className="py-2.5 px-3 text-left">Keterangan</th>
                                <th className="py-2.5 px-2 text-left">Penjual</th>
                                <th className="py-2.5 px-2 text-center">Aksi</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 bg-white">
                              {cust.invoices.map(inv => {
                                const overdueDays = inv.jatuhTempo
                                  ? diffDaysIso(todayWib, inv.jatuhTempo)
                                  : 0;
                                return (
                                  <tr key={inv.id} className="hover:bg-slate-50">
                                    <td
                                      className="py-2.5 px-4 text-left font-mono font-bold text-slate-900 truncate"
                                      title={inv.noFaktur}
                                    >
                                      {inv.noFaktur}
                                    </td>
                                    <td className="py-2.5 px-2 text-center text-slate-600 font-medium truncate">
                                      {formatPeriodMonthLabel(inv.periodMonth)}
                                    </td>
                                    <td className="py-2.5 px-2 text-center font-mono text-slate-600 whitespace-nowrap">
                                      {formatShortWibDate(inv.tglFaktur)}
                                    </td>
                                    <td className="py-2.5 px-2 text-center whitespace-nowrap">
                                      <div className="inline-flex items-center justify-center gap-1.5">
                                        <span className="font-mono text-slate-700">
                                          {formatShortWibDate(inv.jatuhTempo)}
                                        </span>
                                        {inv.jatuhTempo && overdueDays > 0 ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                                            <Clock className="w-3 h-3" />
                                            Lewat {overdueDays}h
                                          </span>
                                        ) : inv.jatuhTempo && overdueDays === 0 ? (
                                          <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                                            Hari Ini
                                          </span>
                                        ) : inv.jatuhTempo ? (
                                          <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                            {Math.abs(overdueDays)}h lagi
                                          </span>
                                        ) : null}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                      {formatIdrCurrency(inv.nilaiFaktur)}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                      {inv.jumlahRetur > 0
                                        ? formatIdrCurrency(inv.jumlahRetur)
                                        : '-'}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900 whitespace-nowrap">
                                      {formatIdrCurrency(inv.terutang)}
                                    </td>
                                    <td
                                      className="py-2.5 px-3 text-left text-slate-600 truncate"
                                      title={inv.keterangan || '-'}
                                    >
                                      {inv.keterangan || '-'}
                                    </td>
                                    <td
                                      className="py-2.5 px-2 text-left font-semibold text-slate-700 truncate"
                                      title={inv.namaPenjual}
                                    >
                                      {inv.namaPenjual}
                                    </td>
                                    <td className="py-2.5 px-2 text-center">
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteSingleInvoice(inv)}
                                        title={`Hapus faktur ${inv.noFaktur}`}
                                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="bg-white border border-slate-200 rounded-xl shadow-none overflow-hidden">
            <FinancePaginationBar
              totalItems={orderedLedgerInvoices.length}
              currentPage={currentPage}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setCurrentPage(1);
              }}
              itemLabel="faktur"
            />
          </div>
        </div>
      )}

      {/* Modal Upload Excel Bulanan (11 Kolom) */}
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
                    Upload Excel Faktur Belum Lunas (11 Kolom)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Kelompokkan data berdasarkan Bulan Data dan pilih mode impor ke database server.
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
                      name="unpaid-import-mode"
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
                      name="unpaid-import-mode"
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
                      <strong>Konfirmasi Ganti Data Bulan Ini:</strong> Seluruh data Faktur Belum Lunas periode{' '}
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
                        : 'Kolom: Nama Kota, Nama Pelanggan, No. Faktur, Tgl Faktur, Jatuh Tempo, Nilai Faktur, Jumlah Retur, Terutang, Limit Pelanggan, Keterangan, Nama Penjual.'}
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
                        Pratinjau Bulan Data {formatPeriodMonthLabel(uploadPeriodMonth)}: {parsedPreview.length} faktur · {previewSummary.customers} pelanggan · {previewSummary.cities} kota
                      </span>
                    </div>
                    <span className="font-mono font-bold tabular-nums">
                      Total Terutang: {formatIdrCurrency(previewSummary.totalTerutang)}
                    </span>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-64">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-500 text-[11px] font-semibold uppercase">
                        <tr>
                          <th className="py-2 px-3">Kota</th>
                          <th className="py-2 px-3">Pelanggan</th>
                          <th className="py-2 px-3">No. Faktur</th>
                          <th className="py-2 px-3">Tgl Faktur</th>
                          <th className="py-2 px-3">Jatuh Tempo</th>
                          <th className="py-2 px-3 text-right">Terutang</th>
                          <th className="py-2 px-3 text-right">Limit</th>
                          <th className="py-2 px-3">Penjual</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {parsedPreview.slice(0, 50).map((row, i) => (
                          <tr key={`${row.noFaktur}-${i}`}>
                            <td className="py-1.5 px-3 text-slate-700">{row.namaKota}</td>
                            <td className="py-1.5 px-3 font-semibold text-slate-900">{row.namaPelanggan}</td>
                            <td className="py-1.5 px-3 font-mono font-bold text-slate-900">{row.noFaktur}</td>
                            <td className="py-1.5 px-3 font-mono text-slate-600">{row.tglFaktur || '-'}</td>
                            <td className="py-1.5 px-3 font-mono text-slate-600">{row.jatuhTempo || '-'}</td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatIdrCurrency(row.terutang)}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-600">
                              {row.limitPelanggan > 0 ? formatIdrCurrency(row.limitPelanggan) : '-'}
                            </td>
                            <td className="py-1.5 px-3 text-slate-700">{row.namaPenjual}</td>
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
                    Riwayat Upload Faktur Belum Lunas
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
                    Belum ada riwayat unggahan Faktur Belum Lunas.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold uppercase">
                      <tr>
                        <th className="py-2.5 px-3">Bulan Data</th>
                        <th className="py-2.5 px-3 text-right">Jml Faktur</th>
                        <th className="py-2.5 px-3 text-right">Total Terutang</th>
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

      {/* Modal Konfirmasi Hapus Bulan Data */}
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
                  Hapus Data {formatPeriodMonthLabel(deletePeriodTarget)}?
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Seluruh data Faktur Belum Lunas pada bulan ini akan dihapus permanen dari database server.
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
                onClick={() => void handleDeletePeriodSnapshot()}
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
