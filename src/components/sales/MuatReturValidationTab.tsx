import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  RotateCcw,
  PackageMinus,
  PackagePlus,
  PackageX,
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  Search,
  RefreshCw,
  FileSpreadsheet,
  MapPin,
  ExternalLink,
  ShieldCheck,
  Trash2,
  X,
  Truck,
  Store,
  FileText,
  Package,
  Calendar,
  Navigation,
  Loader2,
  ClipboardCheck,
  Receipt
} from 'lucide-react';
import {
  driverReportService,
  DriverHelperReport,
  getLocalDateStr
} from '../../services/driverReportService';
import { logisticsStore } from '../../services/store';
import { branchStore } from '../../services/branchStore';
import { useToast } from '../../context/ToastContext';
import { ExifMetadataBadge } from '../../utils/exifMetadata';
import { resolvePreciseCustomerGps } from '../../utils/preciseCustomerGps';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import { listenCrewChanged } from '../crew/crewApi';

type IssueCategoryFilter = 'all' | 'salah_muat' | 'lebih_muat' | 'kurang_muat' | 'retur';
type ValidationStatusFilter = 'all' | 'pending' | 'verified' | 'follow_up' | 'resolved';
type PurchasingStatusFilter = 'all' | 'pending' | 'validated';
type PurchasingReturnType = 'Barang Toko' | 'Barang Rusak' | 'Minta Ganti';
type ReturnTypeFilter = 'all' | PurchasingReturnType;

interface MuatReturValidationTabProps {
  embeddedInLogistics?: boolean;
  warehouseOnlyMode?: boolean;
}

const DISCREPANCY_CATEGORIES = new Set<string>([
  'salah_muat',
  'lebih_muat',
  'kurang_muat',
  'retur'
]);

const PURCHASING_RETURN_OPTIONS: Array<{
  value: PurchasingReturnType;
  label: string;
  description: string;
  badgeCls: string;
}> = [
  {
    value: 'Barang Toko',
    label: 'Barang Toko',
    description: 'Barang dikembalikan & masuk ke stok retur toko.',
    badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200'
  },
  {
    value: 'Barang Rusak',
    label: 'Barang Rusak',
    description: 'Barang rusak atau cacat saat pengiriman/gudang.',
    badgeCls: 'bg-rose-50 text-rose-700 border-rose-200'
  },
  {
    value: 'Minta Ganti',
    label: 'Minta Ganti',
    description: 'Barang diajukan penggantian atau tukar ke supplier.',
    badgeCls: 'bg-blue-50 text-blue-700 border-blue-200'
  }
];

const isPurchasingValidated = (rep: DriverHelperReport): boolean =>
  rep.purchasingValidationStatus === 'validated' ||
  Boolean(rep.returnInvoiceNumber && rep.returnInvoiceNumber.trim());

const getPurchasingReturnMeta = (returnType?: string) => {
  const matched = PURCHASING_RETURN_OPTIONS.find(o => o.value === returnType);
  if (matched) return matched;
  return {
    value: (returnType || 'Barang Toko') as PurchasingReturnType,
    label: returnType || 'Barang Toko',
    description: '',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200'
  };
};

const getTodayWibIso = (): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return getLocalDateStr();
  }
};

const formatReadableWibDate = (isoDate: string): string => {
  const clean = String(isoDate || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return 'Semua Tanggal';
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

const formatWibTimestamp = (iso?: string): string => {
  if (!iso) return '';
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return '';
  return (
    dt.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }) + ' WIB'
  );
};

const getCategoryMeta = (cat: DriverHelperReport['category']) => {
  if (cat === 'salah_muat') {
    return {
      label: 'Salah Muat',
      badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
      icon: <PackageX className="w-3.5 h-3.5" />
    };
  }
  if (cat === 'lebih_muat') {
    return {
      label: 'Lebih Muat',
      badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
      icon: <PackagePlus className="w-3.5 h-3.5" />
    };
  }
  if (cat === 'kurang_muat') {
    return {
      label: 'Kurang Muat',
      badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: <PackageMinus className="w-3.5 h-3.5" />
    };
  }
  return {
    label: 'Barang Retur',
    badgeCls: 'bg-slate-100 text-slate-700 border-slate-200',
    icon: <RotateCcw className="w-3.5 h-3.5" />
  };
};

const getValidationStatusMeta = (rep: DriverHelperReport) => {
  const validatorTag = rep.validatedBy ? ` (${rep.validatedBy})` : '';
  if (rep.validationDecision === 'approved') {
    return {
      label: `Disetujui Admin Penjualan${validatorTag}`,
      shortLabel: 'Disetujui / Valid',
      badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: <CheckCircle2 className="w-3.5 h-3.5" />
    };
  }
  if (rep.validationDecision === 'follow_up' || rep.status === 'follow_up') {
    return {
      label: `Perlu Tindak Lanjut${validatorTag}`,
      shortLabel: 'Perlu Tindak Lanjut',
      badgeCls: 'bg-blue-50 text-blue-700 border-blue-200',
      icon: <AlertTriangle className="w-3.5 h-3.5" />
    };
  }
  if (rep.validationDecision === 'rejected' || rep.status === 'resolved') {
    return {
      label: `Ditolak Admin Penjualan${validatorTag}`,
      shortLabel: 'Ditolak / Tidak Sesuai',
      badgeCls: 'bg-rose-50 text-rose-700 border-rose-200',
      icon: <XCircle className="w-3.5 h-3.5" />
    };
  }
  if (rep.status === 'verified') {
    return {
      label: `Disetujui Admin Penjualan${validatorTag}`,
      shortLabel: 'Disetujui / Valid',
      badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      icon: <CheckCircle2 className="w-3.5 h-3.5" />
    };
  }
  return {
    label: 'Menunggu Admin Penjualan',
    shortLabel: 'Menunggu Validasi',
    badgeCls: 'bg-amber-50 text-amber-800 border-amber-200',
    icon: <Clock className="w-3.5 h-3.5" />
  };
};

export const MuatReturValidationTab: React.FC<MuatReturValidationTabProps> = ({
  embeddedInLogistics = false,
  warehouseOnlyMode = false
}) => {
  const { addNotification } = useToast();
  const todayWibIso = useMemo(() => getTodayWibIso(), []);
  const [branches, setBranches] = useState(() => branchStore.getActiveBranches());
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [currentUser, setCurrentUser] = useState(() => logisticsStore.getCurrentUser());
  const [reports, setReports] = useState<DriverHelperReport[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [storeTick, setStoreTick] = useState(0);

  const activeBranchLabel = useMemo(() => {
    if (selectedBranchId === 'all') return 'Semua Cabang';
    return branches.find(b => b.id === selectedBranchId)?.name || 'Semua Cabang';
  }, [selectedBranchId, branches]);

  // Filters — Default Tanggal Hari Ini (WIB YYYY-MM-DD) & Semua Status agar data tervalidasi tetap tampil
  const [categoryFilter, setCategoryFilter] = useState<IssueCategoryFilter>('all');
  const [statusFilter, setStatusFilter] = useState<ValidationStatusFilter>('all');
  const [purchasingStatusFilter, setPurchasingStatusFilter] = useState<PurchasingStatusFilter>('all');
  const [returnTypeFilter, setReturnTypeFilter] = useState<ReturnTypeFilter>('all');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayWibIso());
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Photo Modal
  const [photoModalReport, setPhotoModalReport] = useState<DriverHelperReport | null>(null);
  const [photoModalIndex, setPhotoModalIndex] = useState<number>(0);
  const [isLoadingModalPhoto, setIsLoadingModalPhoto] = useState<boolean>(false);

  // Sales Validation Modal
  const [validateModalReport, setValidateModalReport] = useState<DriverHelperReport | null>(null);
  const [decisionInput, setDecisionInput] = useState<'approved' | 'follow_up' | 'rejected'>('approved');
  const [validationNoteInput, setValidationNoteInput] = useState<string>('');
  const [gpsStatusInput, setGpsStatusInput] = useState<'valid' | 'mismatch'>('valid');
  const [isSubmittingSales, setIsSubmittingSales] = useState<boolean>(false);

  // Purchasing Validation Modal
  const [purchasingModalReport, setPurchasingModalReport] = useState<DriverHelperReport | null>(null);
  const [purchasingReturnTypeInput, setPurchasingReturnTypeInput] = useState<PurchasingReturnType>('Barang Toko');
  const [returnInvoiceInput, setReturnInvoiceInput] = useState<string>('');
  const [purchasingNotesInput, setPurchasingNotesInput] = useState<string>('');
  const [purchasingFormError, setPurchasingFormError] = useState<string | null>(null);
  const [isSubmittingPurchasing, setIsSubmittingPurchasing] = useState<boolean>(false);

  // GPS Validation & Map Modal
  const [gpsModalReport, setGpsModalReport] = useState<DriverHelperReport | null>(null);
  const [gpsModalDecision, setGpsModalDecision] = useState<'valid' | 'mismatch'>('valid');
  const [gpsModalNote, setGpsModalNote] = useState<string>('');

  // Delete Modal (Super Admin Only)
  const [deleteTargetReport, setDeleteTargetReport] = useState<DriverHelperReport | null>(null);

  const normalizedRole = useMemo(() => {
    return String(currentUser?.role || '').toLowerCase().trim().replace(/[\s_-]+/g, '');
  }, [currentUser]);

  const isSuperAdmin = normalizedRole === 'superadmin';
  const isSpvLogistik = normalizedRole === 'spvlogistik' || normalizedRole === 'dispatcher';
  const isSpvOperasional = normalizedRole === 'operasional' || normalizedRole === 'spvoperasional';
  const isSalesRole =
    normalizedRole === 'salesadmin' ||
    normalizedRole === 'spvsalesadmin' ||
    isSpvLogistik ||
    isSpvOperasional;
  const isPurchasingRole =
    normalizedRole === 'purchasingadmin' ||
    normalizedRole === 'spvpurchasingadmin' ||
    normalizedRole === 'admpembelian' ||
    normalizedRole === 'spvpembelian';
  const isWarehouseRole =
    Boolean(warehouseOnlyMode) ||
    normalizedRole === 'warehouseadmin' ||
    normalizedRole === 'koordinatorgudang' ||
    normalizedRole === 'gudang';
  const canValidateSales = !isWarehouseRole && (isSuperAdmin || isSalesRole);
  const canValidatePurchasing = !isWarehouseRole && (isSuperAdmin || isPurchasingRole);
  const canViewGpsValidation = !isWarehouseRole && (isSuperAdmin || isSpvLogistik || isSpvOperasional);
  const roleGpsBadgeLabel = isSuperAdmin
    ? 'Super Admin'
    : isSpvOperasional
    ? 'SPV Operasional'
    : 'SPV Logistik';

  const fleets = useMemo(() => logisticsStore.getFleets(), [storeTick]);
  const schedules = useMemo(() => logisticsStore.getSchedules(), [storeTick]);

  // Penguncian inisial armada mengikuti Jadwal Pengiriman Admin (N5 / NS3, NMR / DS4, dll.)
  const resolveFleetInitial = (rep: DriverHelperReport): string => {
    const matchedSchedule = schedules.find(
      s =>
        (rep.scheduleId && (s.id === rep.scheduleId || s.trackingNumber === rep.scheduleId)) ||
        (rep.deliveryId && (s.id === rep.deliveryId || s.trackingNumber === rep.deliveryId))
    );
    if (matchedSchedule) {
      const schFleet =
        matchedSchedule.fleet || fleets.find(f => f.id === matchedSchedule.fleetId);
      const schCode = String(schFleet?.initialCode || matchedSchedule.armada || '').trim();
      if (schCode && schCode !== '-') return schCode;
    }

    const explicitCode = String(
      rep.scheduledFleetInitialCode || rep.fleetInitialCode || ''
    ).trim();
    if (explicitCode && explicitCode !== '-') return explicitCode;

    const rawPlate = String(rep.scheduledPlateNumber || rep.plateNumber || '').trim();
    if (!rawPlate || rawPlate === '-') return '-';
    const norm = rawPlate.replace(/\s+/g, '').toUpperCase();
    const matchedFleet = fleets.find(
      f =>
        f.plateNumber.replace(/\s+/g, '').toUpperCase() === norm ||
        (f.initialCode || '').replace(/\s+/g, '').toUpperCase() === norm
    );
    if (matchedFleet?.initialCode) return matchedFleet.initialCode;
    return rawPlate;
  };

  const formatCleanAreaName = (rawArea?: string): string => {
    const clean = String(rawArea || '').trim();
    if (!clean) return '-';
    const parenMatch = clean.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (parenMatch) {
      const mainPart = parenMatch[1].trim();
      const subPart = parenMatch[2].trim();
      if (
        mainPart.toLowerCase() === subPart.toLowerCase() ||
        mainPart.toLowerCase().includes(subPart.toLowerCase()) ||
        subPart.toLowerCase().includes(mainPart.toLowerCase())
      ) {
        return mainPart;
      }
    }
    return clean;
  };

  const extractCleanIssueNote = (rep: DriverHelperReport): string => {
    const raw = String(rep.notes || '').trim();
    if (!raw) return '-';
    if (/^\[(?:RETUR BARANG|KURANG MUAT|LEBIH MUAT|SALAH MUAT)/i.test(raw)) {
      const dashIdx = raw.lastIndexOf(' — ');
      if (dashIdx >= 0) {
        const tail = raw.slice(dashIdx + 3).trim();
        return tail || '-';
      }
      const gpsStripped = raw
        .replace(/^\[[^\]]+\]\s*/i, '')
        .replace(/\bBarang:\s*[^|]+/i, '')
        .replace(/\|\s*No\.?\s*Faktur\/SO:\s*[^|]+/gi, '')
        .replace(/\|\s*GPS:\s*[^—|]+/gi, '')
        .replace(/^[|\s—-]+/, '')
        .trim();
      return gpsStripped || '-';
    }
    return raw.replace(/\|\s*GPS:\s*-?\d+\.\d+,\s*-?\d+\.\d+/gi, '').trim() || '-';
  };

  useEffect(() => {
    const syncStore = () => {
      setCurrentUser({ ...logisticsStore.getCurrentUser() });
      setStoreTick(t => t + 1);
    };
    const unsub = logisticsStore.subscribe(syncStore);
    return () => unsub();
  }, []);

  const syncFromMemoryCache = useCallback(
    (targetDate: string) => {
      const cached = driverReportService
        .getReports()
        .filter(r => DISCREPANCY_CATEGORIES.has(r.category))
        .filter(r => {
          if (!targetDate) return true;
          const repDate = (r.date || getLocalDateStr(r.timestamp)).slice(0, 10);
          return repDate === targetDate;
        });
      return cached;
    },
    []
  );

  const fetchDiscrepancies = useCallback(
    async (dateOverride?: string, showSpinner = false) => {
      const targetDate = dateOverride !== undefined ? dateOverride : selectedDate;
      if (showSpinner) setIsLoading(true);
      setLoadError(null);
      try {
        const params = new URLSearchParams();
        if (targetDate) params.set('date', targetDate);
        const qs = params.toString();
        const url = qs ? `/api/item-discrepancies?${qs}` : '/api/item-discrepancies';
        const res = await fetchWithTimeout(url, {
          method: 'GET',
          credentials: 'include',
          headers: logisticsStore.buildSessionAuthHeaders({ 'Content-Type': 'application/json' }),
          timeoutMs: 10000
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json?.success === false) {
          throw new Error(json?.error || `Gagal memuat data (${res.status})`);
        }
        const serverRows: DriverHelperReport[] = Array.isArray(json.reports)
          ? json.reports
          : Array.isArray(json.items)
          ? json.items
          : [];
        // Sinkronkan foto yang sudah ada di memori agar thumbnail langsung tampil
        const memById = new Map<string, DriverHelperReport>(
          driverReportService.getReports().map(r => [r.id, r])
        );
        const merged = serverRows.map(r => {
          const cached = memById.get(r.id);
          if (!cached) return r;
          return {
            ...r,
            photoUrl: r.photoUrl || cached.photoUrl,
            photoUrls:
              Array.isArray(r.photoUrls) && r.photoUrls.length > 0
                ? r.photoUrls
                : cached.photoUrls
          };
        });
        setReports(merged);
      } catch (err: any) {
        const fallback = syncFromMemoryCache(targetDate);
        if (fallback.length > 0) {
          setReports(fallback);
        } else {
          setLoadError(err?.message || 'Gagal memuat laporan selisih muat & retur.');
        }
      } finally {
        setIsLoading(false);
      }
    },
    [selectedDate, syncFromMemoryCache]
  );

  useEffect(() => {
    void fetchDiscrepancies(selectedDate, true);
  }, [selectedDate, fetchDiscrepancies]);

  useEffect(() => {
    const handleUpdate = () => {
      void fetchDiscrepancies(selectedDate, false);
    };
    window.addEventListener('driver-report-updated', handleUpdate);
    const unsubCrew = listenCrewChanged(() => {
      void fetchDiscrepancies(selectedDate, false);
    });
    const poll = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchDiscrepancies(selectedDate, false);
    }, 12000);

    return () => {
      window.removeEventListener('driver-report-updated', handleUpdate);
      unsubCrew();
      clearInterval(poll);
    };
  }, [selectedDate, fetchDiscrepancies]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    await fetchDiscrepancies(selectedDate, false);
    setTimeout(() => setIsRefreshing(false), 300);
  };

  useEffect(() => {
    const syncBranch = () => setBranches(branchStore.getActiveBranches());
    return branchStore.subscribe(syncBranch);
  }, []);

  const resolveReportBranchId = (rep: DriverHelperReport): string | null => {
    if (rep.branchId) return rep.branchId;
    const matchedFleet = fleets.find(
      f =>
        rep.plateNumber &&
        rep.plateNumber !== '-' &&
        f.plateNumber.replace(/\s+/g, '').toUpperCase() ===
          rep.plateNumber.replace(/\s+/g, '').toUpperCase()
    );
    const fleetBranch = matchedFleet
      ? branchStore.getFleetBranchId(
          matchedFleet.id,
          matchedFleet.plateNumber,
          matchedFleet.initialCode
        )
      : null;
    if (fleetBranch) return fleetBranch;
    const areaLower = `${rep.areaName || ''} ${rep.customerOutletName || ''}`.toLowerCase();
    if (areaLower.includes('sidoarjo') || areaLower.includes('surabaya')) return 'cab-sidoarjo';
    return null;
  };

  const branchScopedReports = useMemo(() => {
    return reports.filter(r => {
      if (selectedDate) {
        const repDate = (r.date || getLocalDateStr(r.timestamp)).slice(0, 10);
        if (repDate !== selectedDate) return false;
      }
      if (selectedBranchId === 'all') return true;
      const bId = resolveReportBranchId(r);
      if (!bId) return true;
      return bId === selectedBranchId;
    });
  }, [reports, selectedBranchId, selectedDate, fleets]);

  const summary = useMemo(() => {
    return {
      total: branchScopedReports.length,
      pending: branchScopedReports.filter(r => r.status === 'pending').length,
      purchasingPending: branchScopedReports.filter(r => !isPurchasingValidated(r)).length,
      purchasingValidated: branchScopedReports.filter(r => isPurchasingValidated(r)).length,
      salahMuat: branchScopedReports.filter(r => r.category === 'salah_muat').length,
      lebihMuat: branchScopedReports.filter(r => r.category === 'lebih_muat').length,
      kurangMuat: branchScopedReports.filter(r => r.category === 'kurang_muat').length,
      retur: branchScopedReports.filter(r => r.category === 'retur').length
    };
  }, [branchScopedReports]);

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return branchScopedReports.filter(rep => {
      if (categoryFilter !== 'all' && rep.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && rep.status !== statusFilter) return false;
      if (purchasingStatusFilter !== 'all') {
        const validatedByPurch = isPurchasingValidated(rep);
        if (purchasingStatusFilter === 'validated' && !validatedByPurch) return false;
        if (purchasingStatusFilter === 'pending' && validatedByPurch) return false;
      }
      if (returnTypeFilter !== 'all' && rep.purchasingReturnType !== returnTypeFilter) {
        return false;
      }
      if (q) {
        const hayFields = isWarehouseRole
          ? [rep.issueItemName, rep.issueQty, getCategoryMeta(rep.category).label]
          : [
              rep.driverName,
              rep.helperName,
              resolveFleetInitial(rep),
              rep.plateNumber,
              formatCleanAreaName(rep.areaName),
              rep.customerOutletName,
              rep.issueItemName,
              rep.issueItemCode,
              rep.issueQty,
              rep.invoiceNumber,
              extractCleanIssueNote(rep),
              rep.validationNote,
              rep.validatedBy,
              rep.returnInvoiceNumber,
              rep.purchasingReturnType,
              rep.purchasingValidatedBy,
              rep.purchasingNotes
            ];
        const hay = hayFields
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    branchScopedReports,
    categoryFilter,
    statusFilter,
    purchasingStatusFilter,
    returnTypeFilter,
    searchQuery,
    fleets,
    schedules,
    isWarehouseRole
  ]);

  const getResolvedReportGps = (rep: DriverHelperReport) => {
    return resolvePreciseCustomerGps({
      customerName: rep.customerOutletName || rep.issueItemName || '',
      areaName: rep.areaName,
      rawLat: rep.latitude,
      rawLng: rep.longitude,
      rawGmapsUrl: rep.gmapsUrl
    });
  };

  const openPhotoModalForReport = async (rep: DriverHelperReport, startIdx = 0) => {
    setPhotoModalReport(rep);
    setPhotoModalIndex(startIdx);
    const existing = getReportPhotos(rep);
    if (existing.length === 0 && (rep.hasPhoto || rep.has_photo)) {
      setIsLoadingModalPhoto(true);
      try {
        const fetched = await driverReportService.fetchReportPhoto(rep.id);
        setPhotoModalReport(prev =>
          prev && prev.id === rep.id
            ? { ...prev, photoUrl: fetched.photoUrl || undefined, photoUrls: fetched.photoUrls }
            : prev
        );
      } finally {
        setIsLoadingModalPhoto(false);
      }
    }
  };

  const openValidationModal = (rep: DriverHelperReport) => {
    setValidateModalReport(rep);
    setDecisionInput(
      rep.validationDecision === 'rejected'
        ? 'rejected'
        : rep.validationDecision === 'follow_up' || rep.status === 'follow_up'
        ? 'follow_up'
        : 'approved'
    );
    setValidationNoteInput(rep.validationNote || '');
    setGpsStatusInput(rep.gpsValidationStatus === 'mismatch' ? 'mismatch' : 'valid');
  };

  const openGpsValidationModal = (rep: DriverHelperReport) => {
    setGpsModalReport(rep);
    setGpsModalDecision(rep.gpsValidationStatus === 'mismatch' ? 'mismatch' : 'valid');
    setGpsModalNote(rep.gpsValidationNote || '');
  };

  const handleConfirmGpsValidation = (
    targetReport: DriverHelperReport,
    status: 'valid' | 'mismatch',
    noteText?: string
  ) => {
    if (!canViewGpsValidation) return;
    const validatorName = currentUser?.fullName || roleGpsBadgeLabel;
    const updated = driverReportService.validateReportGpsLocation({
      id: targetReport.id,
      gpsStatus: status,
      note: noteText,
      validatedBy: validatorName
    });
    if (updated) {
      setReports(prev => prev.map(r => (r.id === updated.id ? { ...r, ...updated } : r)));
      void fetchDiscrepancies(selectedDate, false);
      const catLabel = getCategoryMeta(targetReport.category).label;
      addNotification(
        'delivery',
        `Validasi Titik GPS ${catLabel}`,
        `Titik koordinat GPS laporan ${targetReport.driverName} ditandai ${
          status === 'valid' ? 'VALID (Sesuai Lokasi)' : 'TIDAK SESUAI LOKASI'
        } oleh ${validatorName}.`
      );
    }
    setGpsModalReport(null);
    setGpsModalNote('');
  };

  const openPurchasingModal = (rep: DriverHelperReport) => {
    setPurchasingModalReport(rep);
    const existingType = rep.purchasingReturnType;
    setPurchasingReturnTypeInput(
      existingType === 'Barang Rusak' || existingType === 'Minta Ganti' || existingType === 'Barang Toko'
        ? existingType
        : 'Barang Toko'
    );
    setReturnInvoiceInput(rep.returnInvoiceNumber || '');
    setPurchasingNotesInput(rep.purchasingNotes || '');
    setPurchasingFormError(null);
  };

  const handleConfirmValidation = async () => {
    if (!validateModalReport || !canValidateSales || isSubmittingSales) return;
    setIsSubmittingSales(true);
    try {
      const updated = await driverReportService.validateSalesItemIssueAsync({
        id: validateModalReport.id,
        decision: decisionInput,
        note: validationNoteInput,
        gpsValidationStatus: canViewGpsValidation ? gpsStatusInput : undefined,
        reportSnapshot: validateModalReport
      });
      setReports(prev => prev.map(r => (r.id === updated.id ? { ...r, ...updated } : r)));
      void fetchDiscrepancies(selectedDate, false);
      const catLabel = getCategoryMeta(validateModalReport.category).label;
      addNotification(
        'delivery',
        `Validasi ${catLabel} Tersimpan`,
        `Laporan ${validateModalReport.driverName} (${validateModalReport.issueItemName || catLabel}) telah divalidasi oleh ${updated.validatedBy || 'Admin Penjualan'}.`
      );
      setValidateModalReport(null);
      setValidationNoteInput('');
    } catch (err: any) {
      addNotification(
        'sla_warning',
        'Gagal Menyimpan Validasi Penjualan',
        err?.message || 'Terjadi kendala saat menyimpan hasil validasi Admin Penjualan.'
      );
    } finally {
      setIsSubmittingSales(false);
    }
  };

  const handleConfirmPurchasingValidation = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!purchasingModalReport || !canValidatePurchasing || isSubmittingPurchasing) return;
    const cleanInvoice = returnInvoiceInput.trim();
    if (!cleanInvoice) {
      setPurchasingFormError('No. Faktur Retur wajib diisi secara manual sebelum menyimpan.');
      return;
    }
    setPurchasingFormError(null);
    setIsSubmittingPurchasing(true);
    try {
      const updated = await driverReportService.validatePurchasingItemIssueAsync({
        id: purchasingModalReport.id,
        purchasingReturnType: purchasingReturnTypeInput,
        returnInvoiceNumber: cleanInvoice,
        purchasingNotes: purchasingNotesInput.trim(),
        reportSnapshot: purchasingModalReport
      });
      setReports(prev => prev.map(r => (r.id === updated.id ? { ...r, ...updated } : r)));
      void fetchDiscrepancies(selectedDate, false);
      addNotification(
        'delivery',
        'Validasi Pembelian Tersimpan',
        `${purchasingReturnTypeInput} • No. Faktur Retur: ${cleanInvoice} berhasil disimpan oleh ${updated.purchasingValidatedBy || 'Adm Pembelian'}.`
      );
      setPurchasingModalReport(null);
      setReturnInvoiceInput('');
      setPurchasingNotesInput('');
    } catch (err: any) {
      setPurchasingFormError(err?.message || 'Gagal menyimpan validasi Pembelian ke server.');
    } finally {
      setIsSubmittingPurchasing(false);
    }
  };

  const handleConfirmDelete = () => {
    if (!deleteTargetReport || !isSuperAdmin) return;
    const targetId = deleteTargetReport.id;
    const targetName = deleteTargetReport.driverName;
    const ok = driverReportService.deleteReport(targetId);
    if (ok) {
      setReports(prev => prev.filter(r => r.id !== targetId));
      void fetchDiscrepancies(selectedDate, false);
      addNotification('delivery', 'Laporan Dihapus', `Laporan barang dari ${targetName} telah dihapus.`);
    }
    setDeleteTargetReport(null);
  };

  const handleExportExcel = () => {
    if (filteredReports.length === 0) return;
    const esc = (v?: string) => `"${String(v || '-').replace(/"/g, '""')}"`;

    if (isWarehouseRole) {
      const headers = ['Tanggal', 'Kategori', 'Nama Item Barang', 'Kuantiti / Qty'];
      const rows = filteredReports.map(r => {
        const catMeta = getCategoryMeta(r.category);
        const dStr = r.date || getLocalDateStr(r.timestamp);
        const unitSuffix =
          r.issueItemUnit && !String(r.issueQty || '').toLowerCase().includes(r.issueItemUnit.toLowerCase())
            ? ` ${r.issueItemUnit}`
            : '';
        return [
          esc(dStr),
          esc(catMeta.label),
          esc(r.issueItemName || '-'),
          esc(`${r.issueQty || '-'}${unitSuffix}`)
        ].join(',');
      });
      const csvContent =
        'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows].join('\n');
      const link = document.createElement('a');
      link.setAttribute('href', encodeURI(csvContent));
      link.setAttribute('download', `Laporan_Item_Retur_Muat_Gudang_${selectedDate || todayWibIso}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }

    const headers = [
      'ID Laporan',
      'Tanggal',
      'Waktu',
      'Kategori',
      'Nama Driver/Helper',
      'Peran',
      'Armada',
      'Area Kirim',
      'Toko / Pelanggan',
      'No. Faktur / SO',
      'Kode Barang',
      'Nama Barang',
      'Jumlah / Qty',
      ...(canViewGpsValidation ? ['Koordinat GPS', 'Status Validasi GPS', 'Validator GPS'] : []),
      'Keterangan',
      'Status Validasi Penjualan',
      'Divalidasi Oleh (Penjualan)',
      'Catatan Validasi Penjualan',
      'Status Validasi Pembelian',
      'Jenis Retur Pembelian',
      'No. Faktur Retur',
      'Divalidasi Oleh (Pembelian)',
      'Catatan Pembelian'
    ];
    const rows = filteredReports.map(r => {
      const catMeta = getCategoryMeta(r.category);
      const stMeta = getValidationStatusMeta(r);
      const gpsInfo = getResolvedReportGps(r);
      const dStr = r.date || getLocalDateStr(r.timestamp);
      const tStr = new Date(r.timestamp).toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit'
      });
      return [
        esc(r.id),
        esc(dStr),
        esc(tStr),
        esc(catMeta.label),
        esc(r.driverName),
        esc(r.userRole || 'Driver'),
        esc(resolveFleetInitial(r)),
        esc(formatCleanAreaName(r.areaName)),
        esc(r.customerOutletName),
        esc(r.invoiceNumber),
        esc(r.issueItemCode),
        esc(r.issueItemName),
        esc(r.issueQty),
        ...(canViewGpsValidation
          ? [
              esc(gpsInfo.coordsFormatted),
              esc(
                r.gpsValidationStatus === 'valid'
                  ? 'GPS Valid'
                  : r.gpsValidationStatus === 'mismatch'
                  ? 'GPS Tidak Sesuai'
                  : 'Belum Divalidasi'
              ),
              esc(r.gpsValidatedBy)
            ]
          : []),
        esc(extractCleanIssueNote(r)),
        esc(stMeta.shortLabel),
        esc(r.validatedBy),
        esc(r.validationNote),
        esc(isPurchasingValidated(r) ? 'Tervalidasi Pembelian' : 'Menunggu Validasi Pembelian'),
        esc(r.purchasingReturnType),
        esc(r.returnInvoiceNumber),
        esc(r.purchasingValidatedBy),
        esc(r.purchasingNotes)
      ].join(',');
    });
    const csvContent =
      'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `Validasi_Muat_Retur_Driver_Helper_${selectedDate || todayWibIso}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getReportPhotos = (rep: DriverHelperReport): string[] => {
    if (Array.isArray(rep.photoUrls) && rep.photoUrls.length > 0) return rep.photoUrls;
    return rep.photoUrl ? [rep.photoUrl] : [];
  };

  const activeModalPhotos = photoModalReport ? getReportPhotos(photoModalReport) : [];
  const activeModalPhotoUrl =
    activeModalPhotos[photoModalIndex] || activeModalPhotos[0] || null;

  return (
    <div className="space-y-4 bg-slate-50 p-2 sm:p-4 rounded-xl text-slate-900">
      {/* Header Banner (Visual Flat / Modern Clean Design) */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Validasi Barang Salah Muat, Lebih Muat, Kurang Muat &amp; Retur
            </h2>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-blue-50 text-blue-600 border border-blue-200 text-xs font-semibold">
              {selectedDate === todayWibIso
                ? `Hari Ini (${formatReadableWibDate(todayWibIso)})`
                : selectedDate
                ? formatReadableWibDate(selectedDate)
                : 'Semua Tanggal'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {isWarehouseRole
              ? `Ringkasan item & kuantiti retur atau selisih muat Gudang (${activeBranchLabel}).`
              : `Verifikasi bukti foto barang${canViewGpsValidation ? ' & titik koordinat GPS' : ''} dari kru lapangan (${activeBranchLabel}).`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!embeddedInLogistics && (
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              aria-label="Filter Cabang"
              className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Cabang</option>
              {branches.map(b => (
                <option key={b.id} value={b.id}>
                  Cabang {b.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={handleManualRefresh}
            className="h-9 px-3.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold flex items-center gap-1.5 border border-slate-200 cursor-pointer transition"
          >
            <RefreshCw className={`w-4 h-4 text-slate-500 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredReports.length === 0}
            className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition disabled:cursor-not-allowed"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Ekspor Excel</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards (Flat Clean Seragam) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Total Laporan
          </span>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5 leading-none">
            {summary.total}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-amber-700 block">
            Menunggu Penjualan
          </span>
          <div className="text-2xl font-bold text-amber-600 font-mono tabular-nums mt-1.5 leading-none">
            {summary.pending}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-blue-600 block">
            Menunggu Pembelian
          </span>
          <div className="text-2xl font-bold text-blue-600 font-mono tabular-nums mt-1.5 leading-none">
            {summary.purchasingPending}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-emerald-700 block">
            Tervalidasi Pembelian
          </span>
          <div className="text-2xl font-bold text-emerald-600 font-mono tabular-nums mt-1.5 leading-none">
            {summary.purchasingValidated}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-rose-700 block">
            Salah Muat
          </span>
          <div className="text-2xl font-bold text-rose-600 font-mono tabular-nums mt-1.5 leading-none">
            {summary.salahMuat}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-600 block">
            Lebih Muat
          </span>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5 leading-none">
            {summary.lebihMuat}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-600 block">
            Kurang Muat
          </span>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5 leading-none">
            {summary.kurangMuat}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-600 block">
            Barang Retur
          </span>
          <div className="text-2xl font-bold text-slate-900 font-mono tabular-nums mt-1.5 leading-none">
            {summary.retur}
          </div>
        </div>
      </div>

      {/* Filters Toolbar (Flat Border Seragam + Pintasan Hari Ini / Semua Tanggal + Filter Pembelian) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-col xl:flex-row xl:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isWarehouseRole
                  ? 'Cari nama item barang atau kuantiti...'
                  : 'Cari driver/helper, barang, toko, no. faktur/SO, no. faktur retur, atau armada...'
              }
              className="w-full h-10 pl-10 pr-4 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="relative flex items-center">
              <Calendar className="w-4 h-4 absolute left-3 text-blue-600 pointer-events-none" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Filter Tanggal Laporan"
                className="h-10 pl-9 pr-3 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:border-blue-600"
              />
            </div>

            <button
              type="button"
              onClick={() => setSelectedDate(todayWibIso)}
              className={`h-10 px-3 rounded-lg text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                selectedDate === todayWibIso
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Hari Ini
            </button>

            <button
              type="button"
              onClick={() => setSelectedDate('')}
              className={`h-10 px-3 rounded-lg text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                selectedDate === ''
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Semua Tanggal
            </button>
          </div>
        </div>

        {!isWarehouseRole && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as IssueCategoryFilter)}
              aria-label="Filter Kategori Barang"
              className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Kategori</option>
              <option value="salah_muat">Salah Muat</option>
              <option value="lebih_muat">Lebih Muat</option>
              <option value="kurang_muat">Kurang Muat</option>
              <option value="retur">Barang Retur</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ValidationStatusFilter)}
              aria-label="Filter Status Validasi Penjualan"
              className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Status</option>
              <option value="pending">Menunggu Admin Penjualan</option>
              <option value="verified">Disetujui Admin Penjualan</option>
              <option value="follow_up">Perlu Tindak Lanjut</option>
              <option value="resolved">Ditolak Admin Penjualan</option>
            </select>

            <select
              value={purchasingStatusFilter}
              onChange={(e) => setPurchasingStatusFilter(e.target.value as PurchasingStatusFilter)}
              aria-label="Filter Status Pembelian"
              className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Status Pembelian</option>
              <option value="pending">Menunggu Validasi Pembelian</option>
              <option value="validated">Sudah Divalidasi Pembelian</option>
            </select>

            <select
              value={returnTypeFilter}
              onChange={(e) => setReturnTypeFilter(e.target.value as ReturnTypeFilter)}
              aria-label="Filter Jenis Retur Pembelian"
              className="h-9 px-3 rounded-lg bg-white border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:border-blue-600 cursor-pointer"
            >
              <option value="all">Semua Jenis Retur</option>
              <option value="Barang Toko">Barang Toko</option>
              <option value="Barang Rusak">Barang Rusak</option>
              <option value="Minta Ganti">Minta Ganti</option>
            </select>

            {(selectedDate !== todayWibIso ||
              categoryFilter !== 'all' ||
              statusFilter !== 'all' ||
              purchasingStatusFilter !== 'all' ||
              returnTypeFilter !== 'all' ||
              searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(todayWibIso);
                  setCategoryFilter('all');
                  setStatusFilter('all');
                  setPurchasingStatusFilter('all');
                  setReturnTypeFilter('all');
                  setSearchQuery('');
                }}
                className="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs sm:text-sm font-semibold text-slate-700 cursor-pointer transition"
              >
                Reset
              </button>
            )}
          </div>
        )}
      </div>

      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-rose-700">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchDiscrepancies(selectedDate, true)}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer self-start sm:self-auto"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Report List */}
      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-2.5 text-sm font-medium text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Memuat laporan selisih muat &amp; barang retur...</span>
        </div>
      ) : filteredReports.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
          <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <h3 className="text-base font-bold text-slate-900">
            {selectedDate
              ? `Tidak Ada Laporan pada Tanggal ${formatReadableWibDate(selectedDate)}`
              : 'Belum Ada Laporan Retur atau Selisih Muat'}
          </h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Laporan beserta foto bukti dan titik koordinat GPS yang dikirim dari Portal Driver akan langsung muncul di sini.
          </p>
          {selectedDate && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs sm:text-sm font-semibold text-blue-600 cursor-pointer transition"
              >
                Tampilkan Semua Tanggal
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredReports.map(rep => {
            const catMeta = getCategoryMeta(rep.category);
            const stMeta = getValidationStatusMeta(rep);
            const photos = getReportPhotos(rep);
            const resolvedGps = getResolvedReportGps(rep);
            const armadaInitial = resolveFleetInitial(rep);
            const cleanAreaName = formatCleanAreaName(rep.areaName);
            const cleanSubAreaLabel = formatCleanAreaName(resolvedGps.subAreaLabel);
            const cleanNotes = extractCleanIssueNote(rep);
            const unitSuffix =
              rep.issueItemUnit &&
              !String(rep.issueQty || '').toLowerCase().includes(rep.issueItemUnit.toLowerCase())
                ? ` ${rep.issueItemUnit}`
                : '';
            const timeFormatted = new Date(rep.timestamp).toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit'
            });
            const dateFormatted = rep.date || getLocalDateStr(rep.timestamp);

            if (isWarehouseRole) {
              return (
                <div
                  key={rep.id}
                  className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-bold border ${catMeta.badgeCls}`}
                      >
                        {catMeta.icon}
                        <span>{catMeta.label}</span>
                      </span>
                      <span className="text-sm font-mono tabular-nums text-slate-500">
                        {dateFormatted}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-base font-bold text-slate-900">
                      <Package className="w-4 h-4 text-blue-600 shrink-0" />
                      <span className="truncate">{rep.issueItemName || '-'}</span>
                    </div>
                  </div>

                  <div className="shrink-0 sm:text-right">
                    <span className="text-xs font-medium text-slate-500 block">
                      Kuantiti / Qty
                    </span>
                    <span className="text-lg font-bold font-mono tabular-nums text-blue-600">
                      {rep.issueQty || '-'}{unitSuffix}
                    </span>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={rep.id}
                className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 hover:border-blue-300 transition space-y-3.5"
              >
                {/* Top Status & Meta Line */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${catMeta.badgeCls}`}
                    >
                      {catMeta.icon}
                      <span>{catMeta.label}</span>
                    </span>

                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${stMeta.badgeCls}`}
                    >
                      {stMeta.icon}
                      <span>{stMeta.label}</span>
                    </span>

                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                        isPurchasingValidated(rep)
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'
                      }`}
                    >
                      {isPurchasingValidated(rep) ? (
                        <ClipboardCheck className="w-3.5 h-3.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isPurchasingValidated(rep)
                          ? 'Tervalidasi Pembelian'
                          : 'Menunggu Validasi Pembelian'}
                      </span>
                    </span>

                    {canViewGpsValidation && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                          rep.gpsValidationStatus === 'valid'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : rep.gpsValidationStatus === 'mismatch'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        <span>
                          {rep.gpsValidationStatus === 'valid'
                            ? 'GPS Valid'
                            : rep.gpsValidationStatus === 'mismatch'
                            ? 'GPS Tidak Sesuai'
                            : 'GPS Tercatat'}
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-sm font-mono tabular-nums text-slate-600">
                    {rep.invoiceNumber && (
                      <span className="font-bold text-slate-800 flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 text-slate-400" />
                        {rep.invoiceNumber}
                      </span>
                    )}
                    <span className="font-semibold">
                      {dateFormatted} · {timeFormatted} WIB
                    </span>
                  </div>
                </div>

                {/* Main 3-Column Flat Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-100">
                  <div>
                    <span className="text-xs font-medium text-slate-500 block">
                      Pelapor &amp; Armada
                    </span>
                    <div className="text-[15px] font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-blue-600 shrink-0" />
                      <span className="truncate">
                        {rep.driverName} ({rep.userRole || 'Driver'})
                      </span>
                    </div>
                    <div className="text-sm text-slate-600 mt-0.5">
                      <span className="font-mono font-bold text-slate-900">{armadaInitial}</span> · {cleanAreaName}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs font-medium text-slate-500 block">
                      Barang &amp; Kuantiti
                    </span>
                    <div className="text-[15px] font-bold text-slate-900 mt-0.5 flex items-center gap-1.5 flex-wrap">
                      <Package className="w-4 h-4 text-slate-500 shrink-0" />
                      {rep.issueItemCode && (
                        <span className="font-mono text-xs font-bold text-blue-600">
                          [{rep.issueItemCode}]
                        </span>
                      )}
                      <span className="truncate">
                        {rep.issueItemName || 'Lihat Keterangan'}
                      </span>
                    </div>
                    <div className="text-[15px] font-bold font-mono tabular-nums text-blue-600 mt-0.5">
                      Qty: {rep.issueQty || '-'}{unitSuffix}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs font-medium text-slate-500 block">
                      Pelanggan / Toko &amp; Lokasi GPS
                    </span>
                    <div className="text-[15px] font-bold text-slate-900 mt-0.5 flex items-center gap-1.5">
                      <Store className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="truncate">
                        {rep.customerOutletName || cleanAreaName || '-'}
                      </span>
                    </div>
                    {canViewGpsValidation ? (
                      <div className="text-xs sm:text-sm font-mono tabular-nums text-slate-600 mt-0.5 truncate">
                        {resolvedGps.coordsFormatted} · <span className="font-sans font-semibold">{cleanSubAreaLabel}</span>
                      </div>
                    ) : (
                      <div className="text-sm text-slate-500 mt-0.5 truncate">
                        Area: {cleanAreaName}
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Strip: Notes, Photos & Actions */}
                <div className="pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="text-sm text-slate-700">
                      <span className="font-bold text-slate-900 mr-1.5">Keterangan:</span>
                      <span>{cleanNotes}</span>
                    </div>
                    {canViewGpsValidation && rep.gpsValidatedBy && (
                      <div className="text-xs sm:text-sm text-slate-600">
                        GPS divalidasi oleh <strong className="text-slate-900">{rep.gpsValidatedBy}</strong>
                        {rep.gpsValidationNote ? ` — "${rep.gpsValidationNote}"` : ''}
                      </div>
                    )}
                    {(rep.validationNote || rep.validatedBy) && (
                      <div className="text-xs sm:text-sm text-blue-700">
                        <strong className="mr-1.5">
                          Hasil Validasi Admin Penjualan ({rep.validatedBy || 'Admin Penjualan'}):
                        </strong>
                        <span className="text-slate-800 font-medium">
                          {rep.validationNote || rep.solution}
                        </span>
                      </div>
                    )}
                    {isPurchasingValidated(rep) && (
                      <div className="mt-1.5 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold border ${
                              getPurchasingReturnMeta(rep.purchasingReturnType).badgeCls
                            }`}
                          >
                            {rep.purchasingReturnType || 'Barang Toko'}
                          </span>
                          <span className="text-xs sm:text-sm font-bold font-mono tabular-nums text-slate-900">
                            No. Faktur Retur: {rep.returnInvoiceNumber}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600">
                          <strong className="text-slate-800">
                            Validasi Pembelian ({rep.purchasingValidatedBy || 'Adm Pembelian'}):
                          </strong>{' '}
                          {rep.purchasingReturnType} • No. Faktur Retur:{' '}
                          <span className="font-mono font-semibold text-slate-900">
                            {rep.returnInvoiceNumber}
                          </span>
                          {rep.purchasingValidatedAt
                            ? ` • ${formatWibTimestamp(rep.purchasingValidatedAt)}`
                            : ''}
                        </div>
                        {rep.purchasingNotes && (
                          <div className="text-xs text-slate-600">
                            <span className="font-semibold text-slate-700">Catatan Pembelian:</span>{' '}
                            {rep.purchasingNotes}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5 flex-wrap justify-between lg:justify-end shrink-0">
                    {photos.length > 0 ? (
                      <div className="flex items-center gap-2">
                        {photos.slice(0, 2).map((pUrl, pIdx) => {
                          const slotLabel =
                            rep.category === 'retur'
                              ? pIdx === 0
                                ? 'Faktur'
                                : 'Barang'
                              : `Foto ${pIdx + 1}`;
                          return (
                            <button
                              key={`${rep.id}-thumb-${pIdx}`}
                              type="button"
                              onClick={() => void openPhotoModalForReport(rep, pIdx)}
                              title={`Klik untuk memperbesar ${slotLabel}`}
                              className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 group cursor-pointer"
                            >
                              <img
                                src={pUrl}
                                alt={slotLabel}
                                className="w-full h-full object-cover group-hover:scale-105 transition"
                              />
                              <div className="absolute inset-x-0 bottom-0 bg-slate-900/75 text-white text-[10px] font-semibold py-0.5 px-1 text-center truncate">
                                {slotLabel}
                              </div>
                            </button>
                          );
                        })}
                        {photos.length > 2 && (
                          <button
                            type="button"
                            onClick={() => void openPhotoModalForReport(rep, 2)}
                            className="h-14 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            +{photos.length - 2}
                          </button>
                        )}
                      </div>
                    ) : (rep.hasPhoto || rep.has_photo) ? (
                      <button
                        type="button"
                        onClick={() => void openPhotoModalForReport(rep, 0)}
                        className="h-9 px-3 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer transition"
                      >
                        Lihat Foto Bukti
                      </button>
                    ) : null}

                    <div className="flex items-center gap-2 flex-wrap">
                      {canViewGpsValidation && (
                        <button
                          type="button"
                          onClick={() => openGpsValidationModal(rep)}
                          className="h-9 px-3 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-600 border border-blue-200 text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          <span>Peta GPS</span>
                        </button>
                      )}

                      {canValidateSales && (
                        <button
                          type="button"
                          onClick={() => openValidationModal(rep)}
                          className={`h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                            rep.status === 'pending'
                              ? 'bg-blue-600 hover:bg-blue-700 text-white'
                              : 'bg-white hover:bg-slate-50 text-slate-700 border border-slate-200'
                          }`}
                        >
                          <ShieldCheck className="w-4 h-4" />
                          <span>{rep.status === 'pending' ? 'Validasi' : 'Ubah Validasi'}</span>
                        </button>
                      )}

                      {canValidatePurchasing && (
                        <button
                          type="button"
                          onClick={() => openPurchasingModal(rep)}
                          className={`h-9 px-3.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 cursor-pointer transition ${
                            isPurchasingValidated(rep)
                              ? 'bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200'
                              : 'bg-blue-600 hover:bg-blue-700 text-white'
                          }`}
                        >
                          <ClipboardCheck className="w-4 h-4" />
                          <span>
                            {isPurchasingValidated(rep)
                              ? 'Ubah Validasi Pembelian'
                              : 'Validasi Pembelian'}
                          </span>
                        </button>
                      )}

                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => setDeleteTargetReport(rep)}
                          className="h-9 w-9 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 flex items-center justify-center cursor-pointer transition"
                          title="Hapus Laporan (Super Admin)"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Photo Viewer Modal (Flat Modern Clean Design) */}
      {photoModalReport && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setPhotoModalReport(null)}
        >
          <div
            className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden space-y-3 p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Bukti Foto · {getCategoryMeta(photoModalReport.category).label}
                  {photoModalReport.category === 'retur' && activeModalPhotos.length > 1
                    ? ` (${photoModalIndex === 0 ? 'Foto Faktur' : photoModalIndex === 1 ? 'Foto Barang' : `Foto #${photoModalIndex + 1}`})`
                    : ''}
                </h3>
                <p className="text-xs text-slate-500">
                  {photoModalReport.driverName} (Armada: {resolveFleetInitial(photoModalReport)}) · {photoModalReport.issueItemName || '-'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPhotoModalReport(null)}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-xl overflow-hidden border border-slate-200 flex items-center justify-center min-h-[220px] max-h-[60vh]">
              {isLoadingModalPhoto ? (
                <div className="flex items-center gap-2 text-xs font-medium text-slate-500 py-10">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  <span>Memuat foto bukti...</span>
                </div>
              ) : activeModalPhotoUrl ? (
                <img
                  src={activeModalPhotoUrl}
                  alt="Bukti Foto Laporan"
                  className="max-h-[58vh] w-auto object-contain"
                />
              ) : (
                <span className="text-xs text-slate-400 py-10">Foto bukti tidak tersedia.</span>
              )}
            </div>

            {photoModalReport.exifMetadata && (
              <ExifMetadataBadge exif={photoModalReport.exifMetadata} />
            )}

            {activeModalPhotos.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {activeModalPhotos.map((u, idx) => {
                  const thumbLabel =
                    photoModalReport.category === 'retur'
                      ? idx === 0
                        ? 'Foto Faktur'
                        : idx === 1
                        ? 'Foto Barang'
                        : `Foto #${idx + 1}`
                      : `Foto ${idx + 1}`;
                  return (
                    <button
                      key={`val-photo-${idx}`}
                      type="button"
                      onClick={() => setPhotoModalIndex(idx)}
                      className={`relative w-20 h-16 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                        idx === photoModalIndex ? 'border-blue-600' : 'border-slate-200 opacity-75'
                      }`}
                    >
                      <img src={u} alt={thumbLabel} className="w-full h-full object-cover" />
                      <span className="absolute inset-x-0 bottom-0 bg-slate-900/80 text-white text-[9px] font-bold py-0.5 text-center truncate px-1">
                        {thumbLabel}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* GPS MAP & VALIDATION MODAL (Flat Modern Clean Design) */}
      {gpsModalReport && canViewGpsValidation && (() => {
        const gpsData = getResolvedReportGps(gpsModalReport);
        const lat = gpsData.latitude;
        const lng = gpsData.longitude;
        const bbox = `${(lng - 0.008).toFixed(6)},${(lat - 0.006).toFixed(6)},${(lng + 0.008).toFixed(6)},${(lat + 0.006).toFixed(6)}`;
        const osmEmbedUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat.toFixed(6)},${lng.toFixed(6)}`;
        const catMeta = getCategoryMeta(gpsModalReport.category);

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
            onClick={() => setGpsModalReport(null)}
          >
            <div
              className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                    <Navigation className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-bold text-slate-900">
                        Validasi Titik GPS Lapangan · {catMeta.label}
                      </h3>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-blue-50 text-blue-600 border border-blue-200">
                        Akses {roleGpsBadgeLabel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {gpsModalReport.driverName} (Armada: {resolveFleetInitial(gpsModalReport)}) · {gpsModalReport.issueItemName || catMeta.label}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setGpsModalReport(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-4 max-h-[80vh] overflow-y-auto">
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100 relative h-56">
                  <iframe
                    title={`Peta GPS ${gpsModalReport.id}`}
                    src={osmEmbedUrl}
                    className="w-full h-full border-0"
                    loading="lazy"
                  />
                  <div className="absolute bottom-2.5 left-2.5 right-2.5 bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs">
                      <div className="font-bold text-slate-900 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                        <span>{formatCleanAreaName(gpsData.subAreaLabel)}</span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        Lat: {lat.toFixed(6)} · Lng: {lng.toFixed(6)}
                      </div>
                    </div>
                    <a
                      href={gpsData.gmapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Buka di Google Maps</span>
                    </a>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Detail Barang ({catMeta.label})
                    </span>
                    <div className="font-bold text-slate-900">
                      {gpsModalReport.issueItemCode ? `[${gpsModalReport.issueItemCode}] ` : ''}
                      {gpsModalReport.issueItemName || '-'}
                    </div>
                    <div className="text-slate-600">
                      Qty: {gpsModalReport.issueQty || '-'} · Faktur/SO: {gpsModalReport.invoiceNumber || '-'}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Titik Pelanggan &amp; Rute Kirim
                    </span>
                    <div className="font-bold text-slate-900">
                      {gpsModalReport.customerOutletName || formatCleanAreaName(gpsModalReport.areaName) || '-'}
                    </div>
                    <div className="text-slate-600">
                      Area Surat Jalan: {formatCleanAreaName(gpsModalReport.areaName)}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                    Keputusan Validasi Titik Koordinat GPS *
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setGpsModalDecision('valid')}
                      className={`p-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition ${
                        gpsModalDecision === 'valid'
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Titik GPS Valid (Sesuai Lokasi)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setGpsModalDecision('mismatch')}
                      className={`p-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition ${
                        gpsModalDecision === 'mismatch'
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Titik GPS Tidak Sesuai Lokasi</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                    Catatan Validasi GPS (Opsional)
                  </label>
                  <input
                    type="text"
                    value={gpsModalNote}
                    onChange={(e) => setGpsModalNote(e.target.value)}
                    placeholder="Contoh: Titik koordinat GPS akurat berada di lokasi gudang toko penerima..."
                    className="w-full rounded-lg bg-white border border-slate-200 px-3 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setGpsModalReport(null)}
                  className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmGpsValidation(gpsModalReport, gpsModalDecision, gpsModalNote)}
                  className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                >
                  Simpan Validasi GPS
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Validation Decision Modal (Flat Modern Clean Design) */}
      {validateModalReport && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setValidateModalReport(null)}
        >
          <div
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    Validasi Laporan {getCategoryMeta(validateModalReport.category).label}
                  </h3>
                  <p className="text-xs text-slate-500 truncate">
                    {validateModalReport.driverName} · {validateModalReport.issueItemName || 'Item Laporan'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setValidateModalReport(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                <div className="font-bold text-slate-900">
                  {validateModalReport.issueItemCode ? `[${validateModalReport.issueItemCode}] ` : ''}
                  {validateModalReport.issueItemName || '-'}{' '}
                  {validateModalReport.issueQty ? `(${validateModalReport.issueQty})` : ''}
                </div>
                <div className="text-slate-600">
                  Pelanggan: {validateModalReport.customerOutletName || '-'} · No. Faktur/SO: {validateModalReport.invoiceNumber || '-'}
                </div>
                <div className="text-slate-600 italic">
                  &quot;{extractCleanIssueNote(validateModalReport)}&quot;
                </div>
              </div>

              {canViewGpsValidation && (() => {
                const modalGps = getResolvedReportGps(validateModalReport);
                return (
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-blue-700">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>Validasi Titik GPS ({roleGpsBadgeLabel})</span>
                      </div>
                      <a
                        href={modalGps.gmapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-semibold text-blue-600 hover:underline inline-flex items-center gap-1"
                      >
                        <span>{modalGps.coordsFormatted}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setGpsStatusInput('valid')}
                        className={`py-2 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                          gpsStatusInput === 'valid'
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>GPS Sesuai Lokasi</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setGpsStatusInput('mismatch')}
                        className={`py-2 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                          gpsStatusInput === 'mismatch'
                            ? 'bg-rose-600 border-rose-600 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>GPS Tidak Sesuai</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Keputusan Validasi *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setDecisionInput('approved')}
                    className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                      decisionInput === 'approved'
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Setujui / Valid</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDecisionInput('follow_up')}
                    className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                      decisionInput === 'follow_up'
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Tindak Lanjut</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDecisionInput('rejected')}
                    className={`p-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                      decisionInput === 'rejected'
                        ? 'bg-rose-600 border-rose-600 text-white'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>Tolak</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Catatan / Instruksi Validasi ke Driver &amp; Helper
                </label>
                <textarea
                  value={validationNoteInput}
                  onChange={(e) => setValidationNoteInput(e.target.value)}
                  rows={3}
                  placeholder="Contoh: Barang retur sesuai foto telah divalidasi, serahkan ke gudang retur saat kembali ke pabrik..."
                  className="w-full rounded-lg bg-white border border-slate-200 p-3 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div className="shrink-0 px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setValidateModalReport(null)}
                disabled={isSubmittingSales}
                className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmValidation()}
                disabled={isSubmittingSales}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSubmittingSales && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSubmittingSales ? 'Menyimpan...' : 'Simpan Hasil Validasi'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Purchasing Validation Modal (Adm Pembelian / SPV Pembelian / Super Admin — Flat UI) */}
      {purchasingModalReport && canValidatePurchasing && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => !isSubmittingPurchasing && setPurchasingModalReport(null)}
        >
          <form
            onSubmit={handleConfirmPurchasingValidation}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    Validasi Pembelian · {getCategoryMeta(purchasingModalReport.category).label}
                  </h3>
                  <p className="text-xs text-slate-500 truncate">
                    {purchasingModalReport.driverName} · {purchasingModalReport.issueItemName || 'Item Laporan'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPurchasingModalReport(null)}
                disabled={isSubmittingPurchasing}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1">
                <div className="font-bold text-slate-900">
                  {purchasingModalReport.issueItemCode ? `[${purchasingModalReport.issueItemCode}] ` : ''}
                  {purchasingModalReport.issueItemName || '-'}{' '}
                  {purchasingModalReport.issueQty ? `(${purchasingModalReport.issueQty})` : ''}
                </div>
                <div className="text-slate-600">
                  Pelanggan: {purchasingModalReport.customerOutletName || '-'} · No. Faktur/SO:{' '}
                  {purchasingModalReport.invoiceNumber || '-'}
                </div>
                {purchasingModalReport.validatedBy && (
                  <div className="text-emerald-700 font-semibold pt-0.5">
                    Status Penjualan: {getValidationStatusMeta(purchasingModalReport).label}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  1. Tindak Lanjut / Jenis Retur Pembelian *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {PURCHASING_RETURN_OPTIONS.map(opt => {
                    const selected = purchasingReturnTypeInput === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPurchasingReturnTypeInput(opt.value)}
                        className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                          selected
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-bold flex items-center justify-between gap-1">
                          <span>{opt.label}</span>
                          {selected && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                        </div>
                        <p
                          className={`text-[11px] mt-1 leading-snug ${
                            selected ? 'text-blue-100' : 'text-slate-500'
                          }`}
                        >
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="purchasing-return-invoice-input"
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block"
                >
                  2. No. Faktur Retur (Input Manual) *
                </label>
                <input
                  id="purchasing-return-invoice-input"
                  type="text"
                  value={returnInvoiceInput}
                  onChange={(e) => {
                    setReturnInvoiceInput(e.target.value);
                    if (purchasingFormError) setPurchasingFormError(null);
                  }}
                  placeholder="Contoh: FR02-1126-0145"
                  maxLength={100}
                  className={`w-full h-10 rounded-lg bg-white border px-3 text-sm font-mono font-semibold text-slate-900 placeholder-slate-400 focus:outline-none ${
                    purchasingFormError
                      ? 'border-rose-400 focus:border-rose-600'
                      : 'border-slate-200 focus:border-blue-600'
                  }`}
                />
                {purchasingFormError && (
                  <p className="text-xs font-semibold text-rose-600">{purchasingFormError}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="purchasing-notes-input"
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block"
                >
                  3. Catatan Tambahan Pembelian (Opsional)
                </label>
                <textarea
                  id="purchasing-notes-input"
                  value={purchasingNotesInput}
                  onChange={(e) => setPurchasingNotesInput(e.target.value)}
                  rows={2}
                  maxLength={1000}
                  placeholder="Contoh: Barang sudah dicatat untuk klaim penggantian supplier minggu ini..."
                  className="w-full rounded-lg bg-white border border-slate-200 p-3 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div className="shrink-0 px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPurchasingModalReport(null)}
                disabled={isSubmittingPurchasing}
                className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSubmittingPurchasing}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSubmittingPurchasing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSubmittingPurchasing ? 'Menyimpan...' : 'Simpan Validasi Pembelian'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal (Super Admin — Flat Modern Clean Design) */}
      {deleteTargetReport && isSuperAdmin && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setDeleteTargetReport(null)}
        >
          <div
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Hapus Laporan Barang?
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Laporan {deleteTargetReport.issueItemName || getCategoryMeta(deleteTargetReport.category).label} dari {deleteTargetReport.driverName} akan dihapus permanen.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTargetReport(null)}
                className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-semibold text-white cursor-pointer"
              >
                Hapus Laporan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
