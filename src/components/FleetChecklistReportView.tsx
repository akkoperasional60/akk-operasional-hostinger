import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  Truck,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Search,
  FileSpreadsheet,
  RefreshCw,
  Eye,
  BookOpen,
  X,
  Trash2,
  Loader2,
  ChevronDown,
  ChevronRight
} from 'lucide-react';
import { DriverVehicleChecklist } from '../types';
import { driverChecklistService } from '../services/driverChecklistService';
import { MAINTENANCE_COMPONENT_RULES, getMaintenanceRuleForItem } from '../services/maintenanceGuidanceService';
import { logisticsStore } from '../services/store';
import { useToast } from '../context/ToastContext';
import { listenCrewChanged } from './crew/crewApi';

interface FleetChecklistReportViewProps {
  onBackToOperationalReports?: () => void;
}

const getTodayWibIso = (): string => {
  try {
    return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

const ID_SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

const formatShortIdDate = (isoDate: string): string => {
  const parts = String(isoDate || '').slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate || '-';
  const [year, monthStr, day] = parts;
  const monthIdx = Number(monthStr) - 1;
  const monthName = ID_SHORT_MONTHS[monthIdx] || monthStr;
  return `${day} ${monthName} ${year}`;
};

const formatOdometerLabel = (km?: number): string => {
  const val = Number(km || 0);
  if (!Number.isFinite(val) || val <= 0) return '-';
  return `${val.toLocaleString('id-ID')} KM`;
};

const isAutoSystemNote = (note?: string): boolean => {
  if (!note) return true;
  const trimmed = note.trim();
  if (!trimmed) return true;
  return (
    /^Checklist Portal Driver/i.test(trimmed) ||
    /^\d+\/\d+\s*komponen\s*OK$/i.test(trimmed) ||
    /^Semua\s*\d+\s*komponen\s*OK/i.test(trimmed)
  );
};

export const FleetChecklistReportView: React.FC<FleetChecklistReportViewProps> = () => {
  const { addNotification } = useToast();
  const [currentUser, setCurrentUser] = useState(() => logisticsStore.getCurrentUser());
  useEffect(() => {
    const unsub = logisticsStore.subscribe(() => {
      setCurrentUser(logisticsStore.getCurrentUser());
    });
    return () => unsub();
  }, []);

  const isSuperAdmin = useMemo(() => {
    const r = String(currentUser?.role || '').toLowerCase().trim().replace(/[\s_-]+/g, '');
    return r === 'superadmin';
  }, [currentUser]);

  const todayWib = useMemo(() => getTodayWibIso(), []);
  const [checklists, setChecklists] = useState<DriverVehicleChecklist[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'warning' | 'failed'>('all');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayWibIso());
  const [fleetFilter, setFleetFilter] = useState<string>('all');
  const [selectedChecklistModal, setSelectedChecklistModal] = useState<DriverVehicleChecklist | null>(null);
  const [isLoadingModalPhotos, setIsLoadingModalPhotos] = useState(false);
  const [modalPhotoError, setModalPhotoError] = useState('');
  const [isRefreshingChecklists, setIsRefreshingChecklists] = useState(false);
  const [deleteConfirmChecklist, setDeleteConfirmChecklist] = useState<DriverVehicleChecklist | null>(null);
  const [showCatalogModal, setShowCatalogModal] = useState(false);
  const [catalogCategory, setCatalogCategory] = useState<string>('all');
  const [collapsedFleetGroups, setCollapsedFleetGroups] = useState<Record<string, boolean>>({});

  const [isDeletingChecklist, setIsDeletingChecklist] = useState(false);

  const allMasterFleets = useMemo(() => logisticsStore.getFleets(), [checklists]);

  const loadChecklists = async (force = false) => {
    setIsRefreshingChecklists(true);
    try {
      const localList = driverChecklistService.getChecklists();
      setChecklists(localList);
      const syncedList = await driverChecklistService.syncFromServer(force);
      setChecklists(syncedList);
    } finally {
      setIsRefreshingChecklists(false);
    }
  };

  const openChecklistModal = async (chk: DriverVehicleChecklist) => {
    setSelectedChecklistModal(chk);
    setModalPhotoError('');
    const needsFetch =
      Boolean(chk.hasPhoto || chk.has_photo) ||
      chk.items.some(i => Boolean(i.hasPhoto) && !i.photoUrl);
    if (!needsFetch) {
      setIsLoadingModalPhotos(false);
      return;
    }
    setIsLoadingModalPhotos(true);
    try {
      const photosByItemId = await driverChecklistService.fetchChecklistPhotos(chk.id);
      setSelectedChecklistModal(prev => {
        if (!prev || prev.id !== chk.id) return prev;
        return {
          ...prev,
          items: prev.items.map(it =>
            photosByItemId[it.id] ? { ...it, photoUrl: photosByItemId[it.id] } : it
          )
        };
      });
      setChecklists(driverChecklistService.getChecklists());
    } catch (err: any) {
      setModalPhotoError(err?.message || 'Gagal memuat foto inspeksi, silakan coba lagi.');
    } finally {
      setIsLoadingModalPhotos(false);
    }
  };

  useEffect(() => {
    void loadChecklists();
    const handleUpdate = () => {
      setChecklists(driverChecklistService.getChecklists());
    };
    window.addEventListener('driver-checklist-updated', handleUpdate);
    const unsubCrew = listenCrewChanged(() => {
      void driverChecklistService.syncFromServer().then(setChecklists);
    });
    const interval = setInterval(() => {
      void driverChecklistService.syncFromServer().then(setChecklists);
    }, 10000);
    return () => {
      window.removeEventListener('driver-checklist-updated', handleUpdate);
      unsubCrew();
      clearInterval(interval);
    };
  }, []);

  // Scoped by date first for KPIs & dropdown options
  const dateScopedChecklists = useMemo(() => {
    if (!selectedDate) return checklists;
    return checklists.filter(c => c.date === selectedDate);
  }, [checklists, selectedDate]);

  // Unique fleets for Dropdown (combining all checklists or date-scoped checklists so user can always pick any active fleet)
  const fleetDropdownOptions = useMemo(() => {
    const map = new Map<string, { plate: string; type: string; initialCode: string }>();
    allMasterFleets.forEach(f => {
      if (!f.plateNumber || f.plateNumber === '-') return;
      map.set(f.plateNumber, {
        plate: f.plateNumber,
        type: f.vehicleType || 'Armada',
        initialCode: f.initialCode || ''
      });
    });
    checklists.forEach(c => {
      if (!c.plateNumber) return;
      const existing = map.get(c.plateNumber);
      if (!existing) {
        const matched = allMasterFleets.find(f => f.plateNumber.toLowerCase() === c.plateNumber.toLowerCase());
        map.set(c.plateNumber, {
          plate: c.plateNumber,
          type: matched?.vehicleType || c.vehicleType,
          initialCode: matched?.initialCode || ''
        });
      }
    });
    return Array.from(map.values()).sort((a, b) =>
      (a.initialCode || a.plate).localeCompare(b.initialCode || b.plate, 'id')
    );
  }, [checklists, allMasterFleets]);

  // Filtered checklists
  const filteredChecklists = useMemo(() => {
    return dateScopedChecklists.filter(c => {
      if (statusFilter !== 'all' && c.overallStatus !== statusFilter) return false;
      if (fleetFilter !== 'all' && c.plateNumber !== fleetFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matched = allMasterFleets.find(f => f.plateNumber.toLowerCase() === c.plateNumber.toLowerCase());
        const matchDriver = c.driverName.toLowerCase().includes(q);
        const matchPlate = c.plateNumber.toLowerCase().includes(q);
        const matchInitial = matched?.initialCode ? matched.initialCode.toLowerCase().includes(q) : false;
        const matchNotes = !isAutoSystemNote(c.notes) && c.notes ? c.notes.toLowerCase().includes(q) : false;
        const matchIssue = c.items.some(
          it =>
            it.status === 'issue' &&
            (it.name.toLowerCase().includes(q) || (it.note && it.note.toLowerCase().includes(q)))
        );
        return matchDriver || matchPlate || matchInitial || matchNotes || matchIssue;
      }
      return true;
    });
  }, [dateScopedChecklists, statusFilter, fleetFilter, searchQuery, allMasterFleets]);

  // Group checklists by Fleet
  const groupedChecklistsByFleet = useMemo(() => {
    const groupMap = new Map<
      string,
      {
        plateNumber: string;
        vehicleType: string;
        initialCode: string;
        items: DriverVehicleChecklist[];
        passedCount: number;
        warningCount: number;
        failedCount: number;
        latestCheck: DriverVehicleChecklist;
      }
    >();

    filteredChecklists.forEach(chk => {
      const key = chk.plateNumber.trim();
      const matched = allMasterFleets.find(f => f.plateNumber.toLowerCase() === key.toLowerCase());
      const current = groupMap.get(key);
      if (current) {
        current.items.push(chk);
        if (chk.overallStatus === 'passed') current.passedCount += 1;
        else if (chk.overallStatus === 'warning') current.warningCount += 1;
        else if (chk.overallStatus === 'failed') current.failedCount += 1;
      } else {
        groupMap.set(key, {
          plateNumber: key,
          vehicleType: matched?.vehicleType || chk.vehicleType,
          initialCode: matched?.initialCode || '',
          items: [chk],
          passedCount: chk.overallStatus === 'passed' ? 1 : 0,
          warningCount: chk.overallStatus === 'warning' ? 1 : 0,
          failedCount: chk.overallStatus === 'failed' ? 1 : 0,
          latestCheck: chk
        });
      }
    });

    return Array.from(groupMap.values());
  }, [filteredChecklists, allMasterFleets]);

  // KPI Statistics matching active date filter
  const totalCount = dateScopedChecklists.length;
  const passedCount = dateScopedChecklists.filter(c => c.overallStatus === 'passed').length;
  const warningCount = dateScopedChecklists.filter(c => c.overallStatus === 'warning').length;
  const failedCount = dateScopedChecklists.filter(c => c.overallStatus === 'failed').length;
  const activeFleetCount = useMemo(
    () => new Set(dateScopedChecklists.map(c => c.plateNumber.trim())).size,
    [dateScopedChecklists]
  );

  const handleExportCsv = () => {
    if (filteredChecklists.length === 0) return;

    const headers = [
      'Tanggal',
      'Jam (WIB)',
      'Plat Nomor',
      'Inisial Armada',
      'Tipe Armada',
      'Nama Driver',
      'Odometer (KM)',
      'Status Kelayakan',
      'Poin Lolos',
      'Poin Kendala',
      'Keluhan'
    ];
    const rows = filteredChecklists.map(c => {
      const matched = allMasterFleets.find(f => f.plateNumber.toLowerCase() === c.plateNumber.toLowerCase());
      const issueSummary = c.items
        .filter(i => i.status === 'issue')
        .map(i => `${i.name}${i.note ? `: ${i.note}` : ''}`)
        .join('; ');
      return [
        c.date,
        c.time,
        c.plateNumber,
        `"${matched?.initialCode || '-'}"`,
        `"${c.vehicleType}"`,
        `"${c.driverName}"`,
        c.odometerKm || 0,
        c.overallStatus === 'passed' ? 'Aman' : c.overallStatus === 'warning' ? 'Waspada' : 'Kritis',
        c.passedCount,
        c.issueCount,
        `"${(issueSummary || (!isAutoSystemNote(c.notes) ? c.notes : '') || '-').replace(/"/g, '""')}"`
      ];
    });

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Laporan_Checklist_Armada_AKK_${selectedDate || 'Semua'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    addNotification('schedule', 'Export Selesai', 'Data laporan checklist per armada berhasil diekspor ke format CSV.');
  };

  return (
    <div className="bg-slate-50 min-h-full space-y-4">
      {/* Header Halaman */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white border border-slate-200 px-5 py-4 rounded-xl">
        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Laporan Checklist Pemeriksaan Per Armada
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Pantau hasil inspeksi 9 poin armada per tanggal secara ringkas dan cepat.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={() => setShowCatalogModal(true)}
            className="h-9 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs sm:text-sm flex items-center gap-1.5 transition cursor-pointer"
          >
            <BookOpen className="w-4 h-4" />
            <span>Katalog Servis</span>
          </button>

          <button
            type="button"
            onClick={() => void loadChecklists(true)}
            disabled={isRefreshingChecklists}
            className="h-9 px-3 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 text-slate-500 ${isRefreshingChecklists ? 'animate-spin' : ''}`} />
            <span>{isRefreshingChecklists ? 'Memuat...' : 'Segarkan'}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredChecklists.length === 0}
            className="h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs sm:text-sm flex items-center gap-1.5 transition cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Ekspor CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Ringkas (Strict Flat) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-slate-500 block">
            Total Inspeksi {selectedDate === todayWib ? '(Hari Ini)' : selectedDate ? `(${formatShortIdDate(selectedDate)})` : '(Semua)'}
          </span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-2xl font-bold text-slate-900 font-mono tabular-nums leading-none">
              {totalCount}
            </span>
            <span className="text-xs font-medium text-slate-500">
              {activeFleetCount} Armada
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-emerald-700 block">Siap Jalan (Aman)</span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-2xl font-bold text-emerald-600 font-mono tabular-nums leading-none">
              {passedCount}
            </span>
            <span className="text-xs font-medium text-slate-500">9/9 poin OK</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-amber-700 block">Perlu Servis / Waspada</span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-2xl font-bold text-amber-600 font-mono tabular-nums leading-none">
              {warningCount}
            </span>
            <span className="text-xs font-medium text-slate-500">1–2 kendala</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <span className="text-xs font-semibold text-rose-700 block">Kritis (Dilarang Jalan)</span>
          <div className="flex items-baseline justify-between gap-2 mt-1.5">
            <span className="text-2xl font-bold text-rose-600 font-mono tabular-nums leading-none">
              {failedCount}
            </span>
            <span className="text-xs font-medium text-slate-500">Vital gagal</span>
          </div>
        </div>
      </div>

      {/* Bar Filter Tunggal (Pencarian + Tanggal + Dropdown Armada + Dropdown Status) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3">
        <div className="flex flex-col xl:flex-row items-stretch xl:items-center gap-2.5">
          {/* 1. Pencarian cepat */}
          <div className="flex-1 min-w-[200px] relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari armada, driver, atau keluhan..."
              className="w-full h-9 pl-9 pr-8 rounded-lg bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Hapus pencarian"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* 2. Input Tanggal + Pintasan Hari Ini & Semua Tanggal */}
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <div className="flex items-center gap-1.5 h-9 bg-slate-50 px-2.5 rounded-lg border border-slate-200 text-sm">
              <Calendar className="w-4 h-4 text-slate-500 shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-slate-900 focus:outline-none font-mono text-xs sm:text-sm cursor-pointer"
                aria-label="Filter tanggal inspeksi"
              />
            </div>

            <button
              type="button"
              onClick={() => setSelectedDate(todayWib)}
              className={`h-9 px-3 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                selectedDate === todayWib
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Hari Ini
            </button>

            <button
              type="button"
              onClick={() => setSelectedDate('')}
              className={`h-9 px-3 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                selectedDate === ''
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              Semua Tanggal
            </button>
          </div>

          {/* 3. Dropdown Semua Armada */}
          <select
            value={fleetFilter}
            onChange={(e) => setFleetFilter(e.target.value)}
            aria-label="Filter Armada"
            className="h-9 bg-slate-50 border border-slate-200 text-slate-800 text-xs sm:text-sm font-semibold rounded-lg px-3 focus:outline-none focus:border-blue-600 cursor-pointer shrink-0 xl:max-w-[240px]"
          >
            <option value="all">Semua Armada ({fleetDropdownOptions.length})</option>
            {fleetDropdownOptions.map(f => (
              <option key={f.plate} value={f.plate}>
                {f.initialCode ? `${f.initialCode} — ${f.plate}` : f.plate}
              </option>
            ))}
          </select>

          {/* 4. Dropdown Semua Status */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'passed' | 'warning' | 'failed')}
            aria-label="Filter Status"
            className="h-9 bg-slate-50 border border-slate-200 text-slate-800 text-xs sm:text-sm font-semibold rounded-lg px-3 focus:outline-none focus:border-blue-600 cursor-pointer shrink-0"
          >
            <option value="all">Semua Status</option>
            <option value="passed">Aman (9/9 OK)</option>
            <option value="warning">Perlu Servis / Waspada</option>
            <option value="failed">Kritis</option>
          </select>
        </div>
      </div>

      {/* Daftar Laporan Checklist Per Armada */}
      <div className="space-y-3">
        {groupedChecklistsByFleet.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2.5">
            <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 mx-auto">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="text-sm sm:text-base font-bold text-slate-900">
              Tidak Ada Checklist pada {selectedDate ? formatShortIdDate(selectedDate) : 'Filter Ini'}
            </div>
            <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
              {selectedDate
                ? 'Belum ada laporan pemeriksaan armada pada tanggal yang dipilih. Klik "Semua Tanggal" untuk melihat riwayat sebelumnya.'
                : 'Belum ada data checklist yang sesuai dengan kata kunci atau filter.'}
            </p>
            {selectedDate !== '' && (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition cursor-pointer"
              >
                Tampilkan Semua Tanggal
              </button>
            )}
          </div>
        ) : (
          groupedChecklistsByFleet.map(fleetGroup => {
            const isExpanded = !collapsedFleetGroups[fleetGroup.plateNumber];

            return (
              <div
                key={fleetGroup.plateNumber}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                {/* Header Kartu Armada */}
                <div
                  onClick={() =>
                    setCollapsedFleetGroups(prev => ({
                      ...prev,
                      [fleetGroup.plateNumber]: !prev[fleetGroup.plateNumber]
                    }))
                  }
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 cursor-pointer select-none hover:bg-slate-50 transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-blue-50 border border-slate-200 flex items-center justify-center text-blue-600 shrink-0">
                      <Truck className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 font-mono tracking-tight">
                          {fleetGroup.initialCode
                            ? `${fleetGroup.initialCode} • ${fleetGroup.plateNumber}`
                            : fleetGroup.plateNumber}
                        </h3>
                        <span className="text-xs font-medium text-slate-500">
                          ({fleetGroup.vehicleType})
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span>
                          Driver Terakhir:{' '}
                          <strong className="font-semibold text-slate-800">{fleetGroup.latestCheck.driverName}</strong>
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="font-mono tabular-nums">
                          {fleetGroup.latestCheck.time} WIB
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Badge Ringkas Kanan */}
                  <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
                    {fleetGroup.passedCount > 0 && (
                      <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-slate-200 tabular-nums">
                        {fleetGroup.passedCount} Aman
                      </span>
                    )}
                    {fleetGroup.warningCount > 0 && (
                      <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 border border-slate-200 tabular-nums">
                        {fleetGroup.warningCount} Waspada
                      </span>
                    )}
                    {fleetGroup.failedCount > 0 && (
                      <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 text-rose-700 border border-slate-200 tabular-nums">
                        {fleetGroup.failedCount} Kritis
                      </span>
                    )}
                    <div className="p-1.5 rounded-lg bg-slate-50 text-slate-500 border border-slate-200 ml-1">
                      {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </div>
                  </div>
                </div>

                {/* Daftar Baris Inspeksi Ringkas */}
                {isExpanded && (
                  <div className="border-t border-slate-200 divide-y divide-slate-200">
                    {fleetGroup.items.map(checklist => {
                      const issueItems = checklist.items.filter(i => i.status === 'issue');
                      const isSafe = checklist.overallStatus === 'passed' && issueItems.length === 0;
                      const customDriverNote = !isAutoSystemNote(checklist.notes) ? checklist.notes?.trim() : '';

                      if (isSafe) {
                        return (
                          <div
                            key={checklist.id}
                            className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white hover:bg-slate-50/80 transition"
                          >
                            {/* Kiri: Tanggal & Jam | Driver | Odometer */}
                            <div className="flex items-center gap-2 flex-wrap text-xs sm:text-sm text-slate-700">
                              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                {formatShortIdDate(checklist.date)} • {checklist.time} WIB
                              </span>
                              <span className="text-slate-300">|</span>
                              <span>
                                Driver: <strong className="font-semibold text-slate-900">{checklist.driverName}</strong>
                              </span>
                              <span className="text-slate-300">|</span>
                              <span className="font-mono tabular-nums text-slate-600">
                                Odometer: <strong className="text-slate-900">{formatOdometerLabel(checklist.odometerKm)}</strong>
                              </span>
                              {customDriverNote && (
                                <>
                                  <span className="text-slate-300">|</span>
                                  <span className="text-slate-500 italic truncate max-w-xs">
                                    "{customDriverNote}"
                                  </span>
                                </>
                              )}
                            </div>

                            {/* Kanan: Badge Aman + Lihat Rincian + Hapus */}
                            <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 border border-slate-200">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{checklist.passedCount}/{checklist.items.length} OK • Siap Jalan</span>
                              </span>

                              <button
                                type="button"
                                onClick={() => void openChecklistModal(checklist)}
                                className="h-7 px-2.5 rounded-lg bg-white hover:bg-blue-50 text-blue-600 border border-slate-200 hover:border-slate-200 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                                title="Lihat Rincian"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Lihat Rincian</span>
                              </button>

                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteConfirmChecklist(checklist)}
                                  className="h-7 w-7 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 hover:border-slate-200 inline-flex items-center justify-center transition cursor-pointer"
                                  title="Hapus Laporan"
                                  aria-label="Hapus Laporan"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }

                      // Baris Laporan Ada Kendala (8/9 OK / Waspada / Kritis)
                      const isCritical = checklist.overallStatus === 'failed';
                      return (
                        <div key={checklist.id} className="px-4 py-3 bg-white space-y-2">
                          {/* Baris Info Atas */}
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap text-xs sm:text-sm text-slate-700">
                              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                {formatShortIdDate(checklist.date)} • {checklist.time} WIB
                              </span>
                              <span className="text-slate-300">|</span>
                              <span>
                                Driver: <strong className="font-semibold text-slate-900">{checklist.driverName}</strong>
                              </span>
                              <span className="text-slate-300">|</span>
                              <span className="font-mono tabular-nums text-slate-600">
                                Odometer: <strong className="text-slate-900">{formatOdometerLabel(checklist.odometerKm)}</strong>
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
                              <span
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                                  isCritical
                                    ? 'bg-rose-50 text-rose-700 border-slate-200'
                                    : 'bg-amber-50 text-amber-700 border-slate-200'
                                }`}
                              >
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>
                                  {checklist.passedCount}/{checklist.items.length} OK
                                </span>
                              </span>

                              <button
                                type="button"
                                onClick={() => void openChecklistModal(checklist)}
                                className="h-7 px-2.5 rounded-lg bg-white hover:bg-blue-50 text-blue-600 border border-slate-200 hover:border-slate-200 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                                title="Lihat Rincian"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Lihat Rincian</span>
                              </button>

                              {isSuperAdmin && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteConfirmChecklist(checklist)}
                                  className="h-7 w-7 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-slate-200 hover:border-slate-200 inline-flex items-center justify-center transition cursor-pointer"
                                  title="Hapus Laporan"
                                  aria-label="Hapus Laporan"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Kotak Inti Kendala (1 Baris Ringkas per Komponen) */}
                          <div className="space-y-1.5">
                            {issueItems.map(item => {
                              const rule = getMaintenanceRuleForItem(item.name);
                              const itemCritical = rule?.urgencyLevel === 'kritis' || isCritical;
                              return (
                                <div
                                  key={item.id}
                                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs sm:text-sm ${
                                    itemCritical
                                      ? 'bg-rose-50/70 border-slate-200'
                                      : 'bg-amber-50/70 border-slate-200'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                                    <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-white text-slate-700 border border-slate-200 shrink-0">
                                      {item.categoryLabel}
                                    </span>
                                    <span className="font-bold text-slate-900 shrink-0">
                                      {item.name}
                                    </span>
                                    {item.note && (
                                      <span className="text-slate-700">
                                        — "{item.note}"
                                      </span>
                                    )}
                                  </div>
                                  <span
                                    className={`px-2.5 py-0.5 rounded-md text-xs font-semibold shrink-0 self-start sm:self-auto ${
                                      itemCritical
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-amber-100 text-amber-800'
                                    }`}
                                  >
                                    Perlu Perbaikan
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* MODAL RINCIAN LENGKAP 9 POIN CHECKLIST */}
      {selectedChecklistModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-blue-600" />
                  <span>
                    Rincian Inspeksi: <span className="font-mono">{selectedChecklistModal.plateNumber}</span>
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Driver: {selectedChecklistModal.driverName} • {formatShortIdDate(selectedChecklistModal.date)}{' '}
                  {selectedChecklistModal.time} WIB • Odometer: {formatOdometerLabel(selectedChecklistModal.odometerKm)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedChecklistModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                aria-label="Tutup modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-y-auto space-y-4">
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-xs font-medium text-slate-500 block">Status</span>
                  <span className="text-sm font-bold text-slate-900">
                    {selectedChecklistModal.overallStatus === 'passed'
                      ? 'Siap Jalan'
                      : selectedChecklistModal.overallStatus === 'warning'
                      ? 'Perlu Servis'
                      : 'Kritis'}
                  </span>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-xs font-medium text-slate-500 block">Lolos (OK)</span>
                  <span className="text-base font-bold font-mono tabular-nums text-emerald-600">
                    {selectedChecklistModal.passedCount}
                  </span>
                </div>
                <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <span className="text-xs font-medium text-slate-500 block">Bermasalah</span>
                  <span className="text-base font-bold font-mono tabular-nums text-rose-600">
                    {selectedChecklistModal.issueCount}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-bold text-slate-800">
                    Daftar {selectedChecklistModal.items.length} Poin Pemeriksaan Fisik:
                  </h4>
                  {isLoadingModalPhotos && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Memuat foto bukti...</span>
                    </span>
                  )}
                </div>

                {modalPhotoError && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    <span>{modalPhotoError}</span>
                    <button
                      type="button"
                      onClick={() => void openChecklistModal(selectedChecklistModal)}
                      className="rounded-md bg-white border border-slate-200 px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      Coba Lagi
                    </button>
                  </div>
                )}

                <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                  {selectedChecklistModal.items.map((item, idx) => (
                    <div key={item.id} className="p-3.5 flex items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs text-slate-400">{idx + 1}.</span>
                          <span className="text-sm font-bold text-slate-900">{item.name}</span>
                          <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                            {item.categoryLabel}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 pl-4">{item.description}</p>
                        {item.photoUrl ? (
                          <div className="pl-4 pt-1.5">
                            <img
                              src={item.photoUrl}
                              alt={item.name}
                              className="w-full max-w-xs max-h-36 object-cover rounded-lg border border-slate-200"
                            />
                          </div>
                        ) : item.hasPhoto && isLoadingModalPhotos ? (
                          <div className="pl-4 pt-1.5 text-xs text-slate-400 inline-flex items-center gap-1.5">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                            <span>Mengunduh foto komponen...</span>
                          </div>
                        ) : null}
                        {item.note && (
                          <div className="text-xs text-rose-700 pl-4 mt-1">
                            <strong>Keluhan Driver:</strong> {item.note}
                          </div>
                        )}
                      </div>

                      <div className="shrink-0">
                        {item.status === 'ok' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-slate-200">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>OK</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-slate-200">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Kendala</span>
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs sm:text-sm flex items-center justify-between gap-4">
                <div>
                  <span className="text-xs text-slate-500 block">Tanda Tangan Driver:</span>
                  <span className="font-bold text-slate-900">
                    {selectedChecklistModal.driverSignature || selectedChecklistModal.driverName}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-500 block">Petugas Checker DC:</span>
                  <span className="font-bold text-blue-600">
                    {selectedChecklistModal.checkerName || 'Petugas Checker DC'}
                  </span>
                </div>
              </div>
            </div>

            <div className="shrink-0 px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-500">PT Anugrah Kemasan Kreatif</span>
              <button
                type="button"
                onClick={() => setSelectedChecklistModal(null)}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs sm:text-sm transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL KATALOG STANDAR SERVIS ARMADA (Panduan Teknis dipindah ke sini) */}
      {showCatalogModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-50 border border-slate-200 flex items-center justify-center text-blue-600">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Katalog Standar Servis &amp; Penggantian Komponen
                  </h3>
                  <p className="text-xs text-slate-500">
                    Acuan interval servis rutin dan tindakan perbaikan armada AKK.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCatalogModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                aria-label="Tutup katalog"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="shrink-0 px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 overflow-x-auto text-xs sm:text-sm">
              {[
                { key: 'all', label: `Semua (${MAINTENANCE_COMPONENT_RULES.length})` },
                { key: 'mesin_fluida', label: 'Oli & Radiator' },
                { key: 'lampu_listrik', label: 'Air Accu & Kelistrikan' },
                { key: 'rem_roda', label: 'Rem & Ban' },
                { key: 'fisik_dokumen', label: 'Kabin & Inventaris' }
              ].map(cat => (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setCatalogCategory(cat.key)}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition whitespace-nowrap cursor-pointer ${
                    catalogCategory === cat.key
                      ? 'bg-blue-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="p-5 flex-1 overflow-y-auto space-y-3">
              {MAINTENANCE_COMPONENT_RULES.filter(
                r => catalogCategory === 'all' || r.category === catalogCategory
              ).map(rule => (
                <div key={rule.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-900 text-sm">{rule.name}</span>
                      <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                        {rule.categoryLabel}
                      </span>
                    </div>
                    <span
                      className={`text-xs px-2.5 py-0.5 rounded-md font-semibold border ${
                        rule.urgencyLevel === 'kritis'
                          ? 'bg-rose-50 text-rose-700 border-slate-200'
                          : 'bg-amber-50 text-amber-700 border-slate-200'
                      }`}
                    >
                      {rule.urgencyLevel === 'kritis' ? 'Urgensi Kritis' : 'Urgensi Waspada'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs sm:text-sm pt-2 border-t border-slate-100">
                    <div>
                      <span className="text-xs font-bold text-blue-600 block">Interval Servis Rutin</span>
                      <p className="text-slate-700 mt-0.5">{rule.standardInterval}</p>
                    </div>
                    <div>
                      <span className="text-xs font-bold text-amber-700 block">Kondisi Kendala</span>
                      <p className="text-slate-700 mt-0.5">{rule.issueTriggerCondition}</p>
                    </div>
                    <div>
                      <span className="text-xs font-bold text-rose-700 block">Tindakan Segera</span>
                      <p className="text-rose-800 mt-0.5">{rule.immediateAction}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="shrink-0 px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setShowCatalogModal(false)}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs sm:text-sm transition cursor-pointer"
              >
                Tutup Katalog
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Laporan Checklist (Khusus Super Admin) */}
      {deleteConfirmChecklist && isSuperAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="shrink-0 px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-rose-50 border border-slate-200 flex items-center justify-center text-rose-600 shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Hapus Laporan Checklist</h3>
                  <p className="text-xs font-semibold text-rose-600">Otorisasi Super Admin</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteConfirmChecklist(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                aria-label="Tutup konfirmasi hapus"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-y-auto space-y-3 text-sm">
              <p className="text-slate-600 leading-relaxed">
                Apakah Anda yakin ingin menghapus data checklist pemeriksaan armada ini secara permanen?
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5 text-xs sm:text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Driver:</span>
                  <span className="font-bold text-slate-900">{deleteConfirmChecklist.driverName}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Armada:</span>
                  <span className="font-mono font-bold text-slate-900">{deleteConfirmChecklist.plateNumber}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Waktu:</span>
                  <span className="font-mono text-slate-700">
                    {formatShortIdDate(deleteConfirmChecklist.date)} • {deleteConfirmChecklist.time} WIB
                  </span>
                </div>
              </div>
            </div>

            <div className="shrink-0 px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingChecklist}
                onClick={() => setDeleteConfirmChecklist(null)}
                className="px-4 py-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold text-xs sm:text-sm transition cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeletingChecklist}
                onClick={async () => {
                  if (!deleteConfirmChecklist) return;
                  const target = deleteConfirmChecklist;
                  setIsDeletingChecklist(true);
                  try {
                    const ok = await driverChecklistService.deleteChecklistAsync(target.id);
                    if (!ok) {
                      addNotification(
                        'sla_warning',
                        'Gagal Menghapus',
                        'Laporan checklist gagal dihapus dari server. Silakan coba lagi.'
                      );
                      return;
                    }
                    await loadChecklists(true);
                    addNotification(
                      'schedule',
                      'Checklist Berhasil Dihapus',
                      `Data checklist armada ${target.plateNumber} (${target.driverName}) telah dihapus.`
                    );
                    setDeleteConfirmChecklist(null);
                  } finally {
                    setIsDeletingChecklist(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold text-xs sm:text-sm flex items-center gap-1.5 transition cursor-pointer"
              >
                {isDeletingChecklist ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                <span>{isDeletingChecklist ? 'Menghapus...' : 'Ya, Hapus'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
