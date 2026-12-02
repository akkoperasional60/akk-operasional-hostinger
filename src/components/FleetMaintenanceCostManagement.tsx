import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
  Wrench,
  Receipt,
  Plus,
  Search,
  Truck,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  Edit3,
  Trash2,
  X,
  FileSpreadsheet,
  Maximize2,
  Building2,
  CreditCard,
  Fuel,
  Gauge,
  RefreshCw,
} from 'lucide-react';
import {
  MaintenanceCostFormModal,
  MaintenanceCostFormState,
} from './MaintenanceCostFormModal';
import {
  Crew,
  Fleet,
  FleetMaintenanceCost,
  FuelLog,
  MaintenanceCategory,
  MaintenancePaymentStatus,
  Schedule,
} from '../types';
import { logisticsStore } from '../services/store';
import { branchStore } from '../services/branchStore';
import { getCanonicalFleetOrderIndex, sortFleetsByCanonicalOrder } from '../data/mockData';

const MAINTENANCE_CATEGORIES: Array<{
  value: MaintenanceCategory;
  label: string;
  badgeClass: string;
}> = [
  {
    value: 'servis_berkala',
    label: 'Servis Berkala / Tune Up',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  {
    value: 'ganti_oli',
    label: 'Ganti Oli & Filter',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  {
    value: 'ban_velg',
    label: 'Ban, Velg & Spooring',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  {
    value: 'rem_kopling',
    label: 'Sistem Rem & Kopling',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  {
    value: 'aki_kelistrikan',
    label: 'Aki & Kelistrikan',
    badgeClass: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  },
  {
    value: 'mesin_transmisi',
    label: 'Mesin, Gardan & Transmisi',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  {
    value: 'body_box_ac',
    label: 'Perbaikan Box, Bodi & AC',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  {
    value: 'pajak_kir_surat',
    label: 'Biaya Uji KIR / STNK / Pajak',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200',
  },
  {
    value: 'darurat_derek',
    label: 'Perbaikan Darurat / Derek',
    badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
  },
  {
    value: 'lainnya',
    label: 'Biaya Pemeliharaan Lainnya',
    badgeClass: 'bg-slate-50 text-slate-600 border-slate-200',
  },
];

const PAYMENT_STATUS_OPTIONS: MaintenancePaymentStatus[] = [
  'Lunas',
  'Menunggu Approval',
  'Cicilan / Tempo',
  'Dibatalkan',
];

const MONTHS_FULL_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export interface MaintenanceEfficiencyUnitRow {
  fleetId: string;
  initialCode: string;
  plateNumber: string;
  vehicleType: string;
  year: number;
  branchId: string;
  driverName: string;
  partsCost: number;
  laborCost: number;
  otherCost: number;
  totalServiceCost: number;
  fuelLiters: number;
  fuelCost: number;
  totalOperationalCost: number;
  kmStart: number;
  kmEnd: number;
  totalKm: number;
  efficiencyRpPerKm: number;
  serviceCount: number;
  fuelLogCount: number;
  tripCount: number;
}

interface MaintenanceEfficiencySummary {
  totalPartsCost: number;
  totalLaborCost: number;
  totalOtherCost: number;
  totalServiceCost: number;
  totalFuelLiters: number;
  totalFuelCost: number;
  totalOperationalCost: number;
  totalKm: number;
  avgEfficiencyRpPerKm: number;
}

function getCurrentWibMonthKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' })
      .format(new Date())
      .slice(0, 7);
  } catch {
    return new Date().toISOString().slice(0, 7);
  }
}

function getCurrentWibDate(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatMonthLabel(monthKey: string): string {
  if (!monthKey || monthKey === 'all') return 'Semua Bulan';
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  return `${MONTHS_FULL_ID[m - 1] || m} ${y}`;
}

function formatRupiah(amount: number, showDashOnZero = false): string {
  const rounded = Math.round(Number(amount || 0));
  if (showDashOnZero && rounded <= 0) return 'Rp -';
  return `Rp ${rounded.toLocaleString('id-ID')}`;
}

function formatDecimalId(val: number, decimals = 2): string {
  return Number(val || 0).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatIntegerId(val: number): string {
  return Math.round(Number(val || 0)).toLocaleString('id-ID');
}

function normalizePlate(raw?: string): string {
  return String(raw || '').replace(/\s+/g, '').toUpperCase();
}

function normalizeCodeTokens(raw?: string): string[] {
  return String(raw || '')
    .toUpperCase()
    .split(/[\s/\-_(),]+/)
    .map((t) => t.trim())
    .filter((t) => t && !['NMR', 'NLR', 'ELF', 'CANTER', 'HINO', 'ISUZU', 'TRAGA', 'L300'].includes(t));
}

function compressReceiptFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca gambar nota.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar nota tidak valid.'));
      img.onload = () => {
        const maxDim = 960;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

interface FleetMaintenanceCostManagementProps {
  onNavigateToFleets?: () => void;
  onNavigateToSpareParts?: () => void;
}

export const FleetMaintenanceCostManagement: React.FC<FleetMaintenanceCostManagementProps> = ({
  onNavigateToFleets,
  onNavigateToSpareParts,
}) => {
  const currentWibMonth = useMemo(() => getCurrentWibMonthKey(), []);

  const [activeSubTab, setActiveSubTab] = useState<'unit_recap' | 'history'>('unit_recap');

  const [records, setRecords] = useState<FleetMaintenanceCost[]>([]);
  const [fleets, setFleets] = useState<Fleet[]>(() =>
    sortFleetsByCanonicalOrder(logisticsStore.getFleets())
  );
  const [crews, setCrews] = useState<Crew[]>(() => logisticsStore.getCrews());
  const [fuelLogs, setFuelLogs] = useState<FuelLog[]>(() => logisticsStore.getFuelLogs());
  const [schedules, setSchedules] = useState<Schedule[]>(() => logisticsStore.getSchedules());

  const [branches, setBranches] = useState(() => branchStore.getActiveBranches());
  const [selectedBranchId, setSelectedBranchId] = useState<string>('all');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // History sub-tab extra filters
  const [fleetFilter, setFleetFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Efficiency API state
  const [apiUnits, setApiUnits] = useState<MaintenanceEfficiencyUnitRow[]>([]);
  const [apiAvailableMonths, setApiAvailableMonths] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingEfficiency, setIsLoadingEfficiency] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Add/Edit modal
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingRecord, setEditingRecord] = useState<FleetMaintenanceCost | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FleetMaintenanceCost | null>(null);
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  const [formState, setFormState] = useState<MaintenanceCostFormState>({
    fleetId: '',
    serviceDate: getCurrentWibDate(),
    category: 'servis_berkala',
    workTitle: '',
    workshopName: 'Bengkel Mitra / Internal AKK',
    odometerKm: 0,
    partsCost: 0,
    laborCost: 0,
    otherCost: 0,
    paymentStatus: 'Lunas',
    invoiceNumber: '',
    nextServiceKm: '',
    nextServiceDate: '',
    receiptPhotoUrl: '',
    notes: '',
  });

  useEffect(() => {
    const unsubStore = logisticsStore.subscribe(() => {
      setFleets(sortFleetsByCanonicalOrder(logisticsStore.getFleets()));
      setCrews([...logisticsStore.getCrews()]);
      setFuelLogs([...logisticsStore.getFuelLogs()]);
      setSchedules([...logisticsStore.getSchedules()]);
    });
    const unsubBranch = branchStore.subscribe(() => {
      setBranches(branchStore.getActiveBranches());
    });
    return () => {
      unsubStore();
      unsubBranch();
    };
  }, []);

  const effectiveMonthParam = monthFilter === 'current' ? currentWibMonth : monthFilter;

  const fetchMaintenanceCosts = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/fleet-maintenance-costs', { credentials: 'same-origin' });
      const data = await res.json();
      if (res.ok && Array.isArray(data?.data)) {
        setRecords(data.data);
      }
    } catch {
      setFeedback({ type: 'error', text: 'Gagal memuat riwayat biaya servis armada.' });
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchEfficiencySummary = useCallback(async () => {
    setIsLoadingEfficiency(true);
    try {
      const params = new URLSearchParams();
      params.set('branchId', selectedBranchId || 'all');
      params.set('month', effectiveMonthParam || 'all');
      const res = await fetch(`/api/maintenance-efficiency?${params.toString()}`, {
        credentials: 'same-origin',
      });
      const json = await res.json();
      if (res.ok && json?.success && Array.isArray(json.units)) {
        setApiUnits(json.units);
        if (Array.isArray(json.availableMonths)) {
          setApiAvailableMonths(json.availableMonths);
        }
      }
    } catch {
      // Fallback handled by client store reconciliation below
    } finally {
      setIsLoadingEfficiency(false);
    }
  }, [selectedBranchId, effectiveMonthParam]);

  useEffect(() => {
    void fetchMaintenanceCosts();
  }, [fetchMaintenanceCosts]);

  useEffect(() => {
    void fetchEfficiencySummary();
  }, [fetchEfficiencySummary]);

  const handleRefreshAll = async () => {
    await Promise.all([
      fetchMaintenanceCosts(),
      fetchEfficiencySummary(),
      logisticsStore.refreshFuelLogsFromServer?.({
        branchId: selectedBranchId !== 'all' ? selectedBranchId : undefined,
      }),
      logisticsStore.hydrateOperationalDataFromHostinger?.(true),
    ]);
  };

  const branchFleets = useMemo(() => {
    const valid = fleets.filter((f) => {
      const cleanPlate = normalizePlate(f.plateNumber);
      return cleanPlate && !/^FLT-\d+$/i.test(f.plateNumber || '') && !cleanPlate.endsWith('AKK');
    });
    const sorted = sortFleetsByCanonicalOrder(valid);
    if (selectedBranchId === 'all') return sorted;
    return sorted.filter(
      (f) => branchStore.getFleetBranchId(f.id, f.plateNumber, f.initialCode, f.branchId) === selectedBranchId
    );
  }, [fleets, selectedBranchId]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentWibMonth, ...apiAvailableMonths]);
    records.forEach((r) => {
      if (r.serviceDate && r.serviceDate.length >= 7) set.add(r.serviceDate.slice(0, 7));
    });
    fuelLogs.forEach((f) => {
      const d = String(f.date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(d)) set.add(d);
    });
    schedules.forEach((s) => {
      const d = String(s.deliveryDate || s.departureDate || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(d)) set.add(d);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [currentWibMonth, apiAvailableMonths, records, fuelLogs, schedules]);

  // Client-side reconciliation merged with API response so both server DB & live store stay in sync
  const unitEfficiencyRows = useMemo<MaintenanceEfficiencyUnitRow[]>(() => {
    const driverByFleet = new Map<string, string>();
    crews.forEach((c) => {
      if (c.currentFleetId && /driver/i.test(c.role || '') && !driverByFleet.has(c.currentFleetId)) {
        driverByFleet.set(c.currentFleetId, c.name);
      }
    });

    const matchesMonth = (rawDate?: string): boolean => {
      if (effectiveMonthParam === 'all') return true;
      return String(rawDate || '').slice(0, 7) === effectiveMonthParam;
    };

    const matchesFleetItem = (
      unit: { fleetId: string; plateNumber: string; initialCode: string },
      itemFleetId?: string,
      itemPlate?: string,
      itemCode?: string
    ): boolean => {
      if (itemFleetId && unit.fleetId === itemFleetId) return true;
      const uPlate = normalizePlate(unit.plateNumber);
      const iPlate = normalizePlate(itemPlate);
      if (uPlate && iPlate && uPlate === iPlate) return true;
      const uTokens = normalizeCodeTokens(unit.initialCode);
      const iTokens = normalizeCodeTokens(itemCode);
      return uTokens.length > 0 && iTokens.some((t) => uTokens.includes(t));
    };

    const baseUnits: MaintenanceEfficiencyUnitRow[] =
      apiUnits.length > 0
        ? apiUnits
        : branchFleets.map((f) => ({
            fleetId: f.id,
            initialCode: f.initialCode || f.plateNumber,
            plateNumber: f.plateNumber,
            vehicleType: f.vehicleType,
            year: Number(f.year || 0),
            branchId: branchStore.getFleetBranchId(f.id, f.plateNumber, f.initialCode, f.branchId),
            driverName: driverByFleet.get(f.id) || '-',
            partsCost: 0,
            laborCost: 0,
            otherCost: 0,
            totalServiceCost: 0,
            fuelLiters: 0,
            fuelCost: 0,
            totalOperationalCost: 0,
            kmStart: 0,
            kmEnd: 0,
            totalKm: 0,
            efficiencyRpPerKm: 0,
            serviceCount: 0,
            fuelLogCount: 0,
            tripCount: 0,
          }));

    const enriched = baseUnits.map((unit) => {
      const storeFleet = fleets.find(
        (f) => f.id === unit.fleetId || normalizePlate(f.plateNumber) === normalizePlate(unit.plateNumber)
      );
      const driverName =
        unit.driverName && unit.driverName !== '-'
          ? unit.driverName
          : driverByFleet.get(unit.fleetId) || '-';

      // Local maintenance records for selected period (used if local state is newer or API had 0)
      const localMaint = records.filter(
        (r) =>
          r.paymentStatus !== 'Dibatalkan' &&
          matchesMonth(r.serviceDate) &&
          matchesFleetItem(unit, r.fleetId, r.plateNumber, r.initialCode)
      );
      const localParts = Math.round(localMaint.reduce((s, r) => s + Number(r.partsCost || 0), 0));
      const localLabor = Math.round(localMaint.reduce((s, r) => s + Number(r.laborCost || 0), 0));
      const localOther = Math.round(localMaint.reduce((s, r) => s + Number(r.otherCost || 0), 0));

      const partsCost = unit.partsCost > 0 || localMaint.length === 0 ? unit.partsCost : localParts;
      const laborCost = unit.laborCost > 0 || localMaint.length === 0 ? unit.laborCost : localLabor;
      const otherCost = unit.otherCost > 0 || localMaint.length === 0 ? unit.otherCost : localOther;
      const serviceCount = Math.max(unit.serviceCount, localMaint.length);

      // Local fuel logs reconciliation
      const localFuel = fuelLogs.filter(
        (fl) =>
          matchesMonth(fl.date) &&
          matchesFleetItem(unit, fl.fleetId, fl.plateNumber, fl.initialCode)
      );
      const localFuelLiters = Number(
        localFuel.reduce((s, fl) => s + Number(fl.liters || 0), 0).toFixed(2)
      );
      const localFuelCost = Math.round(
        localFuel.reduce((s, fl) => s + Number(fl.totalCost || 0), 0)
      );

      const fuelLiters = unit.fuelLiters > 0 ? unit.fuelLiters : localFuelLiters;
      const fuelCost = unit.fuelCost > 0 ? unit.fuelCost : localFuelCost;
      const fuelLogCount = Math.max(unit.fuelLogCount, localFuel.length);

      // Local odometer reconciliation from Rekap KM / Delivery Schedules
      const localScheds = schedules.filter((sch) => {
        if (String(sch.status || '').toLowerCase() === 'cancelled') return false;
        const dIso = String(sch.deliveryDate || sch.departureDate || sch.createdAt || '').slice(0, 10);
        if (!matchesMonth(dIso)) return false;
        return matchesFleetItem(
          unit,
          sch.fleetId,
          sch.fleet?.plateNumber,
          sch.fleet?.initialCode || sch.armada
        );
      });

      let localMinKm = 0;
      let localMaxKm = 0;
      let localTripDist = 0;
      localScheds.forEach((sch) => {
        const ks = Number(sch.crewOdometerStart || 0);
        const ke = Number(sch.crewOdometerEnd || 0);
        if (ks > 0 && (localMinKm === 0 || ks < localMinKm)) localMinKm = ks;
        if (ke > localMaxKm) localMaxKm = ke;
        if (ks > 0 && ke > ks && ke - ks <= 1500) {
          localTripDist += ke - ks;
        }
      });

      if (localMinKm === 0 || localMaxKm === 0) {
        localFuel.forEach((fl) => {
          const ks = Number(fl.startOdometerKm || 0);
          const ke = Number(fl.endOdometerKm || 0);
          if (ks > 0 && (localMinKm === 0 || ks < localMinKm)) localMinKm = ks;
          if (ke > localMaxKm) localMaxKm = ke;
          if (localTripDist === 0 && Number(fl.distanceKm || 0) > 0) {
            localTripDist += Number(fl.distanceKm || 0);
          }
        });
      }

      const kmStart = unit.kmStart > 0 ? unit.kmStart : localMinKm;
      const kmEnd = unit.kmEnd > 0 ? unit.kmEnd : localMaxKm;
      const span = kmStart > 0 && kmEnd > kmStart ? kmEnd - kmStart : 0;
      const totalKm =
        unit.totalKm > 0 ? unit.totalKm : span > 0 ? span : localTripDist;

      const totalServiceCost = partsCost + laborCost + otherCost;
      const totalOperationalCost = totalServiceCost + fuelCost;
      const efficiencyBase = partsCost + laborCost + fuelCost;
      const efficiencyRpPerKm =
        totalKm > 0 ? Number((efficiencyBase / totalKm).toFixed(2)) : 0;

      return {
        ...unit,
        year: Number(unit.year || storeFleet?.year || 0),
        driverName,
        partsCost,
        laborCost,
        otherCost,
        totalServiceCost,
        fuelLiters,
        fuelCost,
        totalOperationalCost,
        kmStart,
        kmEnd,
        totalKm,
        efficiencyRpPerKm,
        serviceCount,
        fuelLogCount,
      };
    });

    const q = searchQuery.trim().toLowerCase();
    const filtered = enriched.filter((u) => {
      if (selectedBranchId !== 'all' && u.branchId !== selectedBranchId) return false;
      if (!q) return true;
      const hay = `${u.initialCode} ${u.plateNumber} ${u.vehicleType} ${u.driverName}`.toLowerCase();
      return hay.includes(q);
    });

    return filtered.sort((a, b) => {
      const idxA = getCanonicalFleetOrderIndex({
        id: a.fleetId,
        plateNumber: a.plateNumber,
        initialCode: a.initialCode,
      });
      const idxB = getCanonicalFleetOrderIndex({
        id: b.fleetId,
        plateNumber: b.plateNumber,
        initialCode: b.initialCode,
      });
      if (idxA !== idxB) return idxA - idxB;
      return a.initialCode.localeCompare(b.initialCode);
    });
  }, [
    apiUnits,
    branchFleets,
    fleets,
    crews,
    records,
    fuelLogs,
    schedules,
    effectiveMonthParam,
    selectedBranchId,
    searchQuery,
  ]);

  const recapTotals = useMemo<MaintenanceEfficiencySummary>(() => {
    const totals = unitEfficiencyRows.reduce(
      (acc, u) => ({
        totalPartsCost: acc.totalPartsCost + u.partsCost,
        totalLaborCost: acc.totalLaborCost + u.laborCost,
        totalOtherCost: acc.totalOtherCost + u.otherCost,
        totalServiceCost: acc.totalServiceCost + u.totalServiceCost,
        totalFuelLiters: Number((acc.totalFuelLiters + u.fuelLiters).toFixed(2)),
        totalFuelCost: acc.totalFuelCost + u.fuelCost,
        totalOperationalCost: acc.totalOperationalCost + u.totalOperationalCost,
        totalKm: acc.totalKm + u.totalKm,
        avgEfficiencyRpPerKm: 0,
      }),
      {
        totalPartsCost: 0,
        totalLaborCost: 0,
        totalOtherCost: 0,
        totalServiceCost: 0,
        totalFuelLiters: 0,
        totalFuelCost: 0,
        totalOperationalCost: 0,
        totalKm: 0,
        avgEfficiencyRpPerKm: 0,
      }
    );
    const effBase = totals.totalPartsCost + totals.totalLaborCost + totals.totalFuelCost;
    totals.avgEfficiencyRpPerKm =
      totals.totalKm > 0 ? Number((effBase / totals.totalKm).toFixed(2)) : 0;
    return totals;
  }, [unitEfficiencyRows]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      const recBranch = branchStore.getFleetBranchId(r.fleetId, r.plateNumber, r.initialCode, r.branchId);
      if (selectedBranchId !== 'all' && recBranch !== selectedBranchId) return false;
      if (fleetFilter !== 'all' && r.fleetId !== fleetFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && r.paymentStatus !== statusFilter) return false;
      if (effectiveMonthParam !== 'all' && !(r.serviceDate || '').startsWith(effectiveMonthParam)) {
        return false;
      }
      if (q) {
        const hay = `${r.plateNumber} ${r.initialCode || ''} ${r.workTitle} ${r.workshopName} ${r.invoiceNumber || ''} ${r.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    records,
    selectedBranchId,
    fleetFilter,
    categoryFilter,
    statusFilter,
    effectiveMonthParam,
    searchQuery,
  ]);

  const historyKpis = useMemo(() => {
    const active = filteredRecords.filter((r) => r.paymentStatus !== 'Dibatalkan');
    const pending = active.filter((r) => r.paymentStatus === 'Menunggu Approval');
    return {
      count: active.length,
      totalCost: active.reduce((s, r) => s + Number(r.totalCost || 0), 0),
      pendingCount: pending.length,
      pendingAmount: pending.reduce((s, r) => s + Number(r.totalCost || 0), 0),
    };
  }, [filteredRecords]);

  const openAddModal = (preselectedFleetId?: string) => {
    const targetFleet =
      (preselectedFleetId && fleets.find((f) => f.id === preselectedFleetId)) ||
      branchFleets[0] ||
      fleets[0];
    setEditingRecord(null);
    setFormState({
      fleetId: targetFleet?.id || '',
      serviceDate: getCurrentWibDate(),
      category: 'servis_berkala',
      workTitle: '',
      workshopName: 'Bengkel Mitra / Internal AKK',
      odometerKm: targetFleet?.odometerKm || 0,
      partsCost: 0,
      laborCost: 0,
      otherCost: 0,
      paymentStatus: 'Lunas',
      invoiceNumber: '',
      nextServiceKm: '',
      nextServiceDate: '',
      receiptPhotoUrl: '',
      notes: '',
    });
    setIsModalOpen(true);
  };

  const openEditModal = (rec: FleetMaintenanceCost) => {
    setEditingRecord(rec);
    setFormState({
      fleetId: rec.fleetId,
      serviceDate: rec.serviceDate || getCurrentWibDate(),
      category: rec.category,
      workTitle: rec.workTitle,
      workshopName: rec.workshopName,
      odometerKm: rec.odometerKm || 0,
      partsCost: rec.partsCost || 0,
      laborCost: rec.laborCost || 0,
      otherCost: rec.otherCost || 0,
      paymentStatus: rec.paymentStatus,
      invoiceNumber: rec.invoiceNumber || '',
      nextServiceKm: rec.nextServiceKm ? String(rec.nextServiceKm) : '',
      nextServiceDate: rec.nextServiceDate || '',
      receiptPhotoUrl: rec.receiptPhotoUrl || '',
      notes: rec.notes || '',
    });
    setIsModalOpen(true);
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetFleet = fleets.find((f) => f.id === formState.fleetId);
    if (!targetFleet || !formState.workTitle.trim()) {
      setFeedback({ type: 'error', text: 'Pilih armada dan isi uraian pekerjaan servis.' });
      return;
    }

    setIsSaving(true);
    const currentUser = logisticsStore.getCurrentUser();
    const totalCost =
      Number(formState.partsCost || 0) +
      Number(formState.laborCost || 0) +
      Number(formState.otherCost || 0);

    const payload: FleetMaintenanceCost = {
      id: editingRecord ? editingRecord.id : `fmc-${Date.now()}`,
      fleetId: targetFleet.id,
      plateNumber: targetFleet.plateNumber,
      initialCode: targetFleet.initialCode,
      vehicleType: targetFleet.vehicleType,
      branchId: branchStore.getFleetBranchId(
        targetFleet.id,
        targetFleet.plateNumber,
        targetFleet.initialCode,
        targetFleet.branchId
      ),
      serviceDate: formState.serviceDate,
      category: formState.category,
      workTitle: formState.workTitle.trim(),
      workshopName: formState.workshopName.trim() || 'Bengkel Internal AKK',
      odometerKm: Number(formState.odometerKm || 0),
      partsCost: Number(formState.partsCost || 0),
      laborCost: Number(formState.laborCost || 0),
      otherCost: Number(formState.otherCost || 0),
      totalCost,
      paymentStatus: formState.paymentStatus,
      invoiceNumber: formState.invoiceNumber.trim() || undefined,
      nextServiceKm: formState.nextServiceKm ? Number(formState.nextServiceKm) : undefined,
      nextServiceDate: formState.nextServiceDate || undefined,
      receiptPhotoUrl: formState.receiptPhotoUrl || undefined,
      notes: formState.notes.trim() || undefined,
      createdBy: editingRecord?.createdBy || currentUser?.fullName || 'Admin Logistik',
      createdAt: editingRecord?.createdAt || new Date().toISOString(),
    };

    try {
      const url = editingRecord
        ? `/api/fleet-maintenance-costs/${encodeURIComponent(editingRecord.id)}`
        : '/api/fleet-maintenance-costs';
      const method = editingRecord ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Gagal menyimpan biaya servis. Silakan coba lagi.');
      }

      const saved: FleetMaintenanceCost = json.data || payload;
      setRecords((prev) =>
        editingRecord
          ? prev.map((r) => (r.id === saved.id ? saved : r))
          : [saved, ...prev]
      );
      logisticsStore.logActivity(
        editingRecord ? 'Ubah Biaya Servis Armada' : 'Tambah Biaya Servis Armada',
        `${saved.plateNumber} (${saved.workTitle})`,
        `${editingRecord ? 'Memperbarui' : 'Mencatat'} biaya servis ${saved.plateNumber} sebesar ${formatRupiah(saved.totalCost)} di ${saved.workshopName}`,
        editingRecord ? 'ubah' : 'tambah'
      );
      setIsModalOpen(false);
      setFeedback({
        type: 'success',
        text: `Catatan biaya servis ${saved.plateNumber} (${formatRupiah(saved.totalCost)}) berhasil disimpan.`,
      });
      void fetchEfficiencySummary();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan data biaya servis.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      const res = await fetch(`/api/fleet-maintenance-costs/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error('Gagal menghapus catatan biaya servis.');
      setRecords((prev) => prev.filter((r) => r.id !== target.id));
      logisticsStore.logActivity(
        'Hapus Biaya Servis Armada',
        `${target.plateNumber} (${target.workTitle})`,
        `Menghapus catatan biaya servis ${target.plateNumber} sebesar ${formatRupiah(target.totalCost)}`,
        'kurangi'
      );
      setFeedback({
        type: 'success',
        text: `Catatan biaya servis ${target.plateNumber} berhasil dihapus.`,
      });
      void fetchEfficiencySummary();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menghapus catatan.',
      });
    }
  };

  const handleQuickApprove = async (rec: FleetMaintenanceCost) => {
    const updated: FleetMaintenanceCost = { ...rec, paymentStatus: 'Lunas' };
    try {
      const res = await fetch(`/api/fleet-maintenance-costs/${encodeURIComponent(rec.id)}`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
      if (res.ok) {
        setRecords((prev) => prev.map((r) => (r.id === rec.id ? updated : r)));
        setFeedback({
          type: 'success',
          text: `Status pembayaran ${rec.plateNumber} diperbarui menjadi Lunas.`,
        });
        void fetchEfficiencySummary();
      }
    } catch {
      // ignore transient error
    }
  };

  const handleExportExcel = () => {
    const branchLabel =
      selectedBranchId === 'all'
        ? 'Semua Cabang'
        : branches.find((b) => b.id === selectedBranchId)?.name || selectedBranchId;
    const periodLabel = formatMonthLabel(effectiveMonthParam);

    const aoa: Array<Array<string | number | { t: 'n'; f: string; z?: string }>> = [
      ['REKAP BIAYA PEMELIHARAAN & EFISIENSI OPERASIONAL ARMADA'],
      ['Perusahaan', 'PT Anugrah Kemasan Kreatif'],
      ['Cabang', branchLabel, 'Periode', periodLabel],
      [
        'ARMADA',
        'SPAREPART Rp',
        'JASA Rp',
        'SOLAR LTR',
        'SOLAR Rp',
        'KM AWAL',
        'KM AKHIR',
        'TOTAL',
        'EFISIENSI Rp / KM',
      ],
    ];

    const startDataRow = 5; // 1-indexed Excel row for first unit
    unitEfficiencyRows.forEach((u, idx) => {
      const r = startDataRow + idx;
      const armadaLabel = `${u.initialCode} (${u.plateNumber}) - ${u.vehicleType}${
        u.year ? ` (${u.year})` : ''
      }${u.driverName && u.driverName !== '-' ? ` | ${u.driverName}` : ''}`;

      aoa.push([
        armadaLabel,
        u.partsCost,
        u.laborCost,
        u.fuelLiters,
        u.fuelCost,
        u.kmStart,
        u.kmEnd,
        u.totalKm,
        {
          t: 'n',
          f: `IF(H${r}>0,(B${r}+C${r}+E${r})/H${r},0)`,
          z: '#,##0.00',
        },
      ]);
    });

    const lastDataRow = startDataRow + Math.max(0, unitEfficiencyRows.length - 1);
    const totalRowIdx = lastDataRow + 1;
    if (unitEfficiencyRows.length > 0) {
      aoa.push([
        'TOTAL / RATA-RATA ARMADA',
        { t: 'n', f: `SUM(B${startDataRow}:B${lastDataRow})`, z: '#,##0' },
        { t: 'n', f: `SUM(C${startDataRow}:C${lastDataRow})`, z: '#,##0' },
        { t: 'n', f: `SUM(D${startDataRow}:D${lastDataRow})`, z: '#,##0.00' },
        { t: 'n', f: `SUM(E${startDataRow}:E${lastDataRow})`, z: '#,##0' },
        '',
        '',
        { t: 'n', f: `SUM(H${startDataRow}:H${lastDataRow})`, z: '#,##0' },
        {
          t: 'n',
          f: `IF(H${totalRowIdx}>0,(B${totalRowIdx}+C${totalRowIdx}+E${totalRowIdx})/H${totalRowIdx},0)`,
          z: '#,##0.00',
        },
      ]);
    }

    const wsSummary = XLSX.utils.aoa_to_sheet(aoa);
    wsSummary['!cols'] = [
      { wch: 44 },
      { wch: 16 },
      { wch: 14 },
      { wch: 13 },
      { wch: 16 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 20 },
    ];

    // Format numeric cells on data rows cleanly
    for (let r = startDataRow; r <= lastDataRow; r++) {
      ['B', 'C', 'E', 'F', 'G', 'H'].forEach((col) => {
        const ref = `${col}${r}`;
        if (wsSummary[ref] && typeof wsSummary[ref].v === 'number') {
          wsSummary[ref].z = '#,##0';
        }
      });
      const literRef = `D${r}`;
      if (wsSummary[literRef] && typeof wsSummary[literRef].v === 'number') {
        wsSummary[literRef].z = '#,##0.00';
      }
    }

    const historyRows = filteredRecords.map((rec) => {
      const catLabel =
        MAINTENANCE_CATEGORIES.find((c) => c.value === rec.category)?.label || rec.category;
      return {
        Tanggal: rec.serviceDate,
        'Kode Unit': rec.initialCode || '-',
        'Plat Nomor': rec.plateNumber,
        'Tipe Armada': rec.vehicleType,
        Kategori: catLabel,
        'Pekerjaan Servis': rec.workTitle,
        Bengkel: rec.workshopName,
        'No. Nota': rec.invoiceNumber || '-',
        'Odometer (KM)': rec.odometerKm || 0,
        'Sparepart (Rp)': rec.partsCost || 0,
        'Jasa (Rp)': rec.laborCost || 0,
        'Lainnya (Rp)': rec.otherCost || 0,
        'Total (Rp)': rec.totalCost || 0,
        Status: rec.paymentStatus,
        'Dicatat Oleh': rec.createdBy || '-',
      };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Rekap Efisiensi Unit');
    if (historyRows.length > 0) {
      const wsHistory = XLSX.utils.json_to_sheet(historyRows);
      XLSX.utils.book_append_sheet(wb, wsHistory, 'Riwayat Nota Servis');
    }

    const fileSuffix = effectiveMonthParam === 'all' ? getCurrentWibDate() : effectiveMonthParam;
    XLSX.writeFile(wb, `rekap_biaya_servis_efisiensi_${fileSuffix}.xlsx`);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-6 space-y-5">
      {/* HEADER CARD */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-blue-600 shrink-0">
            <Receipt className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Biaya Servis &amp; Pemeliharaan Armada
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Rekap biaya sparepart, jasa bengkel, konsumsi solar BBM, jarak tempuh odometer, serta efisiensi Rp / KM per unit armada.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigateToSpareParts && (
            <button
              type="button"
              onClick={onNavigateToSpareParts}
              className="px-3 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5 text-slate-500" />
              <span>Stok Suku Cadang</span>
            </button>
          )}
          {onNavigateToFleets && (
            <button
              type="button"
              onClick={onNavigateToFleets}
              className="px-3 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Truck className="w-3.5 h-3.5 text-slate-500" />
              <span>Data Armada</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportExcel}
            className="px-3 py-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            onClick={() => openAddModal()}
            className="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Catat Biaya Servis</span>
          </button>
        </div>
      </div>

      {/* FEEDBACK BANNER */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUB-TAB SWITCHER + SHARED FILTER BAR */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setActiveSubTab('unit_recap')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              activeSubTab === 'unit_recap'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            Rekap Biaya &amp; Efisiensi Unit ({unitEfficiencyRows.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('history')}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition cursor-pointer whitespace-nowrap ${
              activeSubTab === 'history'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            Riwayat Nota Servis &amp; Sparepart ({filteredRecords.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative min-w-[210px] flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeSubTab === 'unit_recap'
                  ? 'Cari kode unit, plat, atau supir...'
                  : 'Cari plat, pekerjaan, bengkel, nota...'
              }
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-white border border-slate-200 text-slate-800 placeholder:text-slate-400 focus:outline-hidden focus:border-blue-600"
            />
          </div>

          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-2">
            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              className="bg-transparent text-slate-700 font-medium focus:outline-hidden cursor-pointer"
            >
              <option value="all">Semua Cabang</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2.5 py-2">
            <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              className="bg-transparent text-slate-700 font-medium focus:outline-hidden cursor-pointer"
            >
              <option value="all">Semua Bulan</option>
              <option value="current">Bulan Ini ({formatMonthLabel(currentWibMonth)})</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)} ({m})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleRefreshAll}
            className="px-3 py-2 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 flex items-center gap-1.5 font-semibold cursor-pointer"
            title="Muat ulang & sinkronkan data"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoading || isLoadingEfficiency ? 'animate-spin text-blue-600' : 'text-slate-500'}`}
            />
            <span className="hidden sm:inline">Sinkronkan</span>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* SUB-TAB 1: REKAP BIAYA & EFISIENSI UNIT (9-COLUMN SYMMETRIC TABLE)    */}
      {/* ===================================================================== */}
      {activeSubTab === 'unit_recap' && (
        <div className="space-y-5">
          {/* 4 FLAT KPI CARDS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Total Biaya Servis (Sparepart + Jasa)</span>
                <Wrench className="w-4 h-4 text-blue-600 shrink-0" />
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {formatRupiah(recapTotals.totalPartsCost + recapTotals.totalLaborCost)}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                Part {formatRupiah(recapTotals.totalPartsCost)} &middot; Jasa{' '}
                {formatRupiah(recapTotals.totalLaborCost)}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Total Biaya Solar (BBM)</span>
                <Fuel className="w-4 h-4 text-amber-600 shrink-0" />
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {formatRupiah(recapTotals.totalFuelCost)}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                Total Solar Terpakai: {formatDecimalId(recapTotals.totalFuelLiters, 2)} Liter
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Total Biaya Operasional Armada</span>
                <CreditCard className="w-4 h-4 text-emerald-600 shrink-0" />
              </div>
              <div className="text-xl font-bold text-slate-900 tabular-nums">
                {formatRupiah(
                  recapTotals.totalPartsCost +
                    recapTotals.totalLaborCost +
                    recapTotals.totalFuelCost
                )}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                Gabungan Sparepart, Jasa Bengkel &amp; Solar BBM
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
                <span>Rata-Rata Efisiensi Rp / KM</span>
                <Gauge className="w-4 h-4 text-blue-600 shrink-0" />
              </div>
              <div className="text-xl font-bold text-blue-600 tabular-nums">
                Rp {formatDecimalId(recapTotals.avgEfficiencyRpPerKm, 2)} / km
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                Akumulasi Jarak Tempuh: {formatIntegerId(recapTotals.totalKm)} km
              </div>
            </div>
          </div>

          {/* 9-COLUMN SYMMETRIC TABLE */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Rekap Biaya Pemeliharaan &amp; Efisiensi Rp / KM Per Unit
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Rumus efisiensi: <span className="font-mono text-slate-700">(SPAREPART Rp + JASA Rp + SOLAR Rp) / TOTAL KM</span> &middot; Periode{' '}
                  <span className="font-semibold text-slate-700">{formatMonthLabel(effectiveMonthParam)}</span>
                </p>
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                {unitEfficiencyRows.length} unit armada ditampilkan
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="table-fixed w-full min-w-[1060px] border-collapse text-xs">
                <colgroup>
                  <col className="w-[18%]" />
                  <col className="w-[11%]" />
                  <col className="w-[10%]" />
                  <col className="w-[9%]" />
                  <col className="w-[12%]" />
                  <col className="w-[9%]" />
                  <col className="w-[9%]" />
                  <col className="w-[9%]" />
                  <col className="w-[13%]" />
                </colgroup>
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-4 text-left">Armada</th>
                    <th className="py-3 px-3 text-right">Sparepart Rp</th>
                    <th className="py-3 px-3 text-right">Jasa Rp</th>
                    <th className="py-3 px-3 text-right">Solar Ltr</th>
                    <th className="py-3 px-3 text-right">Solar Rp</th>
                    <th className="py-3 px-3 text-right">KM Awal</th>
                    <th className="py-3 px-3 text-right">KM Akhir</th>
                    <th className="py-3 px-3 text-right">Total</th>
                    <th className="py-3 px-4 text-right">Efisiensi Rp / KM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {unitEfficiencyRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-500">
                        Tidak ada unit armada yang cocok dengan filter cabang atau kata kunci pencarian.
                      </td>
                    </tr>
                  ) : (
                    unitEfficiencyRows.map((unit) => {
                      const effVal = unit.efficiencyRpPerKm;
                      const effTone =
                        unit.totalKm <= 0 || effVal <= 0
                          ? 'text-slate-400'
                          : effVal <= 1500
                          ? 'text-emerald-700'
                          : effVal <= 3000
                          ? 'text-slate-900'
                          : 'text-rose-700';

                      return (
                        <tr
                          key={unit.fleetId}
                          className="hover:bg-slate-50/80 transition-colors"
                        >
                          <td className="py-3.5 px-4 align-top">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900 truncate">
                                {unit.initialCode}
                              </span>
                              <button
                                type="button"
                                onClick={() => openAddModal(unit.fleetId)}
                                className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-600 border border-slate-200 text-[10px] font-semibold cursor-pointer shrink-0"
                                title={`Catat servis untuk ${unit.initialCode}`}
                              >
                                + Servis
                              </button>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                              {unit.plateNumber} &middot; {unit.vehicleType}
                              {unit.year > 0 ? ` (${unit.year})` : ''}
                            </div>
                            <div className="text-[11px] text-slate-600 font-medium truncate mt-0.5">
                              Supir: {unit.driverName || '-'}
                            </div>
                          </td>

                          <td className="py-3.5 px-3 text-right align-middle font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {formatRupiah(unit.partsCost, true)}
                          </td>

                          <td className="py-3.5 px-3 text-right align-middle font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {formatRupiah(unit.laborCost, true)}
                          </td>

                          <td className="py-3.5 px-3 text-right align-middle font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {unit.fuelLiters > 0 ? `${formatDecimalId(unit.fuelLiters, 2)} L` : '-'}
                          </td>

                          <td className="py-3.5 px-3 text-right align-middle font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {formatRupiah(unit.fuelCost, true)}
                          </td>

                          <td className="py-3.5 px-3 text-right align-middle font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {unit.kmStart > 0 ? formatIntegerId(unit.kmStart) : '-'}
                          </td>

                          <td className="py-3.5 px-3 text-right align-middle font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {unit.kmEnd > 0 ? formatIntegerId(unit.kmEnd) : '-'}
                          </td>

                          <td className="py-3.5 px-3 text-right align-middle font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {unit.totalKm > 0 ? `${formatIntegerId(unit.totalKm)} km` : '-'}
                          </td>

                          <td className="py-3.5 px-4 text-right align-middle whitespace-nowrap">
                            {unit.totalKm > 0 ? (
                              <div className="inline-flex flex-col items-end">
                                <span className={`font-mono font-bold tabular-nums text-sm ${effTone}`}>
                                  Rp {formatDecimalId(effVal, 2)}
                                </span>
                                <span className="text-[10px] text-slate-400 tabular-nums">
                                  per km
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 font-mono">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {unitEfficiencyRows.length > 0 && (
                  <tfoot>
                    <tr className="bg-slate-100 border-t-2 border-slate-200 font-bold text-slate-900">
                      <td className="py-3.5 px-4 text-left uppercase tracking-wide text-[11px]">
                        TOTAL / RATA-RATA ARMADA
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatRupiah(recapTotals.totalPartsCost, true)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatRupiah(recapTotals.totalLaborCost, true)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatDecimalId(recapTotals.totalFuelLiters, 2)} L
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatRupiah(recapTotals.totalFuelCost, true)}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-slate-400">-</td>
                      <td className="py-3.5 px-3 text-right font-mono text-slate-400">-</td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatIntegerId(recapTotals.totalKm)} km
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-blue-700 text-sm whitespace-nowrap">
                        Rp {formatDecimalId(recapTotals.avgEfficiencyRpPerKm, 2)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: RIWAYAT NOTA SERVIS & SPAREPART                            */}
      {/* ===================================================================== */}
      {activeSubTab === 'history' && (
        <div className="space-y-4">
          {/* Sub-tab summary + extra filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="text-slate-500">Total Nota Servis: </span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {historyKpis.count} transaksi ({formatRupiah(historyKpis.totalCost)})
                </span>
              </div>
              {historyKpis.pendingCount > 0 && (
                <div className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-700 font-semibold tabular-nums">
                  {historyKpis.pendingCount} Menunggu Approval ({formatRupiah(historyKpis.pendingAmount)})
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={fleetFilter}
                onChange={(e) => setFleetFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 cursor-pointer"
              >
                <option value="all">Semua Armada ({branchFleets.length})</option>
                {branchFleets.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.initialCode ? `[${f.initialCode}] ` : ''}
                    {f.plateNumber} ({f.vehicleType})
                  </option>
                ))}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 cursor-pointer"
              >
                <option value="all">Semua Kategori Servis</option>
                {MAINTENANCE_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 cursor-pointer"
              >
                <option value="all">Semua Status Bayar</option>
                {PAYMENT_STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* History Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="table-fixed w-full min-w-[980px] text-left border-collapse text-xs">
                <colgroup>
                  <col className="w-[13%]" />
                  <col className="w-[16%]" />
                  <col className="w-[24%]" />
                  <col className="w-[16%]" />
                  <col className="w-[14%]" />
                  <col className="w-[10%]" />
                  <col className="w-[7%]" />
                </colgroup>
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-4">Tanggal &amp; Nota</th>
                    <th className="py-3 px-3">Armada</th>
                    <th className="py-3 px-3">Kategori &amp; Pekerjaan</th>
                    <th className="py-3 px-3">Bengkel &amp; KM</th>
                    <th className="py-3 px-3 text-right">Rincian Biaya</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-500">
                        Memuat riwayat biaya servis armada...
                      </td>
                    </tr>
                  ) : filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-500">
                        <Receipt className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                        <p className="font-semibold text-slate-700">
                          Belum ada nota servis pada filter terpilih
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          Klik tombol <strong>Catat Biaya Servis</strong> untuk menambahkan transaksi bengkel atau sparepart.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((rec) => {
                      const catMeta = MAINTENANCE_CATEGORIES.find((c) => c.value === rec.category);
                      const statusCls =
                        rec.paymentStatus === 'Lunas'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : rec.paymentStatus === 'Menunggu Approval'
                          ? 'bg-amber-50 text-amber-700 border-amber-200'
                          : rec.paymentStatus === 'Cicilan / Tempo'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200';

                      return (
                        <tr key={rec.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-4 align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900">
                              {rec.serviceDate}
                            </div>
                            {rec.invoiceNumber && (
                              <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
                                No: {rec.invoiceNumber}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top">
                            <div className="font-bold text-slate-900 truncate">
                              {rec.initialCode || rec.plateNumber}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {rec.plateNumber} &middot; {rec.vehicleType}
                            </div>
                          </td>

                          <td className="py-3 px-3 align-top">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold border mb-1 ${
                                catMeta?.badgeClass || 'bg-slate-50 text-slate-700 border-slate-200'
                              }`}
                            >
                              {catMeta?.label || rec.category}
                            </span>
                            <div className="font-semibold text-slate-900 leading-snug">
                              {rec.workTitle}
                            </div>
                            {rec.notes && (
                              <div className="text-[11px] text-slate-500 truncate mt-0.5" title={rec.notes}>
                                {rec.notes}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top">
                            <div className="font-medium text-slate-800 truncate">{rec.workshopName}</div>
                            <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                              Odo: {formatIntegerId(rec.odometerKm || 0)} km
                            </div>
                          </td>

                          <td className="py-3 px-3 text-right align-top font-mono tabular-nums">
                            <div className="font-bold text-slate-900">
                              {formatRupiah(rec.totalCost)}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              Part: {formatRupiah(rec.partsCost)} &middot; Jasa: {formatRupiah(rec.laborCost)}
                            </div>
                          </td>

                          <td className="py-3 px-3 text-center align-top">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-md text-[11px] font-semibold border ${statusCls}`}
                            >
                              {rec.paymentStatus}
                            </span>
                            {rec.paymentStatus === 'Menunggu Approval' && (
                              <div className="mt-1">
                                <button
                                  type="button"
                                  onClick={() => handleQuickApprove(rec)}
                                  className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                                >
                                  Tandai Lunas &rarr;
                                </button>
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-3 text-center align-top">
                            <div className="flex items-center justify-center gap-1">
                              {rec.receiptPhotoUrl && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewPhotoUrl(rec.receiptPhotoUrl!)}
                                  className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 cursor-pointer"
                                  title="Lihat Foto Nota"
                                >
                                  <Maximize2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditModal(rec)}
                                className="p-1.5 rounded-lg bg-white hover:bg-blue-50 text-blue-600 border border-slate-200 cursor-pointer"
                                title="Edit Catatan"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(rec)}
                                className="p-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 cursor-pointer"
                                title="Hapus Catatan"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT MODAL (STRICT FLAT, NON-CLIPPING 3-ZONE LAYOUT) */}
      <MaintenanceCostFormModal
        isOpen={isModalOpen}
        isEditing={Boolean(editingRecord)}
        isSaving={isSaving}
        fleets={fleets}
        categories={MAINTENANCE_CATEGORIES}
        paymentStatuses={PAYMENT_STATUS_OPTIONS}
        formState={formState}
        setFormState={setFormState}
        onClose={() => setIsModalOpen(false)}
        onSubmit={handleSaveRecord}
        onCompressReceipt={compressReceiptFile}
      />

      {/* DELETE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[1350] bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Hapus Catatan Biaya Servis?</h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-5 flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Anda yakin ingin menghapus catatan <strong className="text-slate-900">{deleteTarget.workTitle}</strong> (
                {deleteTarget.plateNumber}) senilai{' '}
                <strong className="text-slate-900">{formatRupiah(deleteTarget.totalCost)}</strong>?
              </p>
            </div>
            <div className="shrink-0 border-t border-slate-200 bg-slate-50 px-5 py-3 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RECEIPT PHOTO LIGHTBOX */}
      {previewPhotoUrl && (
        <div
          className="fixed inset-0 z-[1400] bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setPreviewPhotoUrl(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
          >
            <div className="shrink-0 px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-white">
              <span className="text-sm font-bold text-slate-900">
                Lampiran Foto Nota / Kwitansi
              </span>
              <button
                type="button"
                onClick={() => setPreviewPhotoUrl(null)}
                className="text-slate-400 hover:text-slate-700 hover:bg-slate-100 p-1.5 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto p-4 bg-slate-50 flex justify-center">
              <img
                src={previewPhotoUrl}
                alt="Nota Servis"
                className="max-h-[70vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
