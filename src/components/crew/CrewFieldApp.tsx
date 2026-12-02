import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle, ArrowUpRight, BellRing, Camera, Check, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck,
  Clock3, CloudOff, FileClock, FileText, ImagePlus, LoaderCircle, LogOut, MapPin, RefreshCw, RotateCcw,
  Search, ShieldCheck, Store, Truck, Users, X
} from 'lucide-react';
import type { UserProfile } from '../../types';
import { logisticsStore } from '../../services/store';
import { driverReportService, type DriverHelperReport } from '../../services/driverReportService';
import { formKirimStore, type FormKirimInvoiceItem } from '../../services/formKirimStore';
import {
  FUEL_STATION_CHOICES, VEHICLE_CHECKLIST_ITEMS, WORK_FOR_SLOT, WORK_LABELS, fetchPortalPhoto, isQaAccount, isCompleted,
  isTodayOrTomorrowTrip, slotForUser, validateVehicleChecklist,
  type CrewSlot, type DepartureValidationData, type FieldReport, type FieldTrip, type FuelStationChoice,
  type InspectionChecklistEntry, type VehicleChecklistKey, type WorkAction
} from './crewModel';
import { acknowledgeSolution, canClaimLive, claimTrip, freshGps, getTripsForUser, listenCrewChanged, markTask,
  moveTrip, recordEndKm, recordKm, submitWorkReport, requestCrewOverride, getCrewOverrideState } from './crewApi';
import { TABS, shortDate, initials, roleName, Button, IconTile, Heading,
  Panel, Empty, TripCard, ActiveTrip, TaskRow, Journey, Dialog, BackButton, ActionGrid, TAB_ART, type Screen } from './CrewFieldUI';
import { CrewLiveCamera, EvidencePreview } from './CrewLiveCamera';
import { DepartureFormModal } from './DepartureFormModal';
import { CrewFormKirimManifest } from './CrewFormKirimManifest';
import { CrewArt } from './CrewIllustrations';
import { validateCameraEvidence, type CameraEvidence } from './crewCaptureEvidence';
import { compressImageForUpload, formatBytesKb } from '../../utils/imageCompressor';
import { useAccurateGps } from '../../hooks/useAccurateGps';
import { extractExifFromFile } from '../../utils/exifMetadata';
import { resolveFuelStationGps } from '../../utils/officialFuelStations';
import './crewFieldV66.css';

function formatSolutionWib(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  const hhmm = d
    .toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
      hour12: false
    })
    .replace('.', ':');
  return `${hhmm} WIB`;
}

function mapDriverReportToFieldReport(r: DriverHelperReport): FieldReport {
  const typeMap: Record<string, WorkAction> = {
    isi_bbm: 'bbm',
    kendala_jalan: 'kendala',
    istirahat: 'toko',
    retur: 'retur',
    kurang_muat: 'retur',
    lebih_muat: 'retur',
    salah_muat: 'retur',
    akhir_kiriman: 'form_kirim'
  };
  const readFlag = Boolean(r.isReadByCrew || r.is_read_by_crew || r.driverAcknowledged);
  return {
    id: r.id,
    type: typeMap[r.category] || 'kendala',
    category: r.category,
    note: r.notes || '',
    by: r.reportedByName || (String(r.userRole || '').toLowerCase().includes('helper') ? r.helperName || r.driverName : r.driverName) || '-',
    byRole: r.userRole,
    driverName: r.driverName,
    helperName: r.helperName,
    at: r.timestamp,
    areaName: r.areaName,
    customerOutletName: r.customerOutletName,
    customerQueueStatus: r.customerQueueStatus,
    status: r.status,
    solution: r.solution,
    solutionBy: r.solutionBy,
    solutionAt: r.solutionAt,
    driverAcknowledged: readFlag,
    driverAcknowledgedAt: r.driverAcknowledgedAt,
    isReadByCrew: readFlag,
    is_read_by_crew: readFlag,
    readByCrewName: r.readByCrewName,
    readByCrewAt: r.readByCrewAt
  };
}

async function buildEvidenceFromPhoto(
  photo: string,
  preferredGps?: { latitude: number; longitude: number; accuracy: number } | null,
  exifGps?: { latitude: number; longitude: number } | null
): Promise<CameraEvidence> {
  const gps =
    preferredGps && Number.isFinite(preferredGps.latitude) && Number.isFinite(preferredGps.longitude)
      ? preferredGps
      : await freshGps().catch(() =>
          exifGps && Number.isFinite(exifGps.latitude) && Number.isFinite(exifGps.longitude)
            ? { latitude: exifGps.latitude, longitude: exifGps.longitude, accuracy: 20 }
            : { latitude: -8.1906, longitude: 114.3708, accuracy: 25 }
        );
  const nowIso = new Date().toISOString();
  return {
    photo,
    source: 'camera',
    capturedAt: nowIso,
    gpsCapturedAt: nowIso,
    gps
  };
}

interface CrewFieldAppProps {
  currentUser: UserProfile;
  onOpenClassic?: () => void;
}
export const CrewFieldApp: React.FC<CrewFieldAppProps> = ({ currentUser: user, onOpenClassic }) => {
  const qa = isQaAccount(user);
  const reduced = useReducedMotion();
  useEffect(() => {
    document.body.classList.add('akk-crew-v65-active');
    document.body.classList.remove('akk-crew-portal-ui');
    return () => { document.body.classList.remove('akk-crew-v65-active'); };
  }, []);
  const [trips, setTrips] = useState<FieldTrip[]>([]);
  const [screen, setScreen] = useState<Screen>('kiriman');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const loadedOnce = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideTargetId, setOverrideTargetId] = useState('');
  const [overrideStatus, setOverrideStatus] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [fault, setFault] = useState('');
  const [message, setMessage] = useState('');
  const [claimId, setClaimId] = useState<string | null>(null);
  const [claimPosition, setClaimPosition] = useState<CrewSlot | null>(null);
  const [claimReceipt, setClaimReceipt] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [taskConfirm, setTaskConfirm] = useState<{tripId: string; kind: 'inspection' | 'waybill'} | null>(null);
  const [inspectionStatuses, setInspectionStatuses] = useState<Partial<Record<VehicleChecklistKey, string>>>({});
  const [inspectionPhotos, setInspectionPhotos] = useState<Partial<Record<VehicleChecklistKey, CameraEvidence>>>({});
  const [inspectionCameraKey, setInspectionCameraKey] = useState<VehicleChecklistKey | null>(null);
  const [reportKind, setReportKind] = useState<WorkAction | null>(null);
  const [reportTripId, setReportTripId] = useState<string | null>(null);
  const [reportNote, setReportNote] = useState('');
  const [reportEvidence, setReportEvidence] = useState<CameraEvidence | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraTarget, setCameraTarget] = useState<'default' | 'bbm' | 'retur_faktur' | 'retur_barang'>('default');
  // BBM fields
  const [fuelLocation, setFuelLocation] = useState<FuelStationChoice>('Farly');
  const [fuelUrgentReason, setFuelUrgentReason] = useState('');
  const [bbmPhotos, setBbmPhotos] = useState<CameraEvidence[]>([]);
  const [bbmExifGps, setBbmExifGps] = useState<{ latitude: number; longitude: number } | null>(null);
  // Kendala fields
  const [kendalaSubType, setKendalaSubType] = useState<'jalan_rute' | 'antri_customer'>('jalan_rute');
  // Absen Toko + Retur structured fields
  const [outletName, setOutletName] = useState('');
  const [returInvoice, setReturInvoice] = useState('');
  const [returItemName, setReturItemName] = useState('');
  const [returQty, setReturQty] = useState('');
  const [returFakturEvidence, setReturFakturEvidence] = useState<CameraEvidence | null>(null);
  const [returBarangEvidence, setReturBarangEvidence] = useState<CameraEvidence | null>(null);
  const [compressingPhoto, setCompressingPhoto] = useState(false);
  const [photoCompressionInfo, setPhotoCompressionInfo] = useState('');
  const [formKirimTick, setFormKirimTick] = useState(0);
  const [kmValue, setKmValue] = useState('');
  const [endKmByTrip, setEndKmByTrip] = useState<Record<string, string>>({});
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const [reportSyncTick, setReportSyncTick] = useState(0);
  const [photoModal, setPhotoModal] = useState<{ title: string; urls: string[]; loading: boolean; error?: string } | null>(null);
  const alive = useRef(true);
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const pendingRefresh = useRef(false);
  const mutationInFlight = useRef(false);
  const selfActionAtRef = useRef(0);
  const historyRequestedRef = useRef(false);
  const prevActiveTripRef = useRef<{ id: string; phase: string } | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const main = useRef<HTMLElement | null>(null);

  const accurateGps = useAccurateGps({
    enabled: screen === 'laporan' && reportKind === 'bbm',
    timeoutMs: 15000
  });

  const liveBbmGpsFix = useMemo(() => {
    if (accurateGps.reading) {
      return {
        latitude: accurateGps.reading.latitude,
        longitude: accurateGps.reading.longitude,
        accuracy: Math.max(1, accurateGps.reading.accuracyMeters || 15)
      };
    }
    return null;
  }, [accurateGps.reading]);

  const liveBbmSpbuPreview = useMemo(() => {
    if (reportKind !== 'bbm') return null;
    const rawLat = accurateGps.reading?.latitude ?? bbmExifGps?.latitude ?? null;
    const rawLng = accurateGps.reading?.longitude ?? bbmExifGps?.longitude ?? null;
    if (rawLat === null || rawLng === null) return null;
    return resolveFuelStationGps({
      fuelLocation,
      rawLat,
      rawLng
    });
  }, [reportKind, fuelLocation, accurateGps.reading, bbmExifGps]);

  // Guaranteed finally { setLoading(false); setRefreshing(false); } prevents hanging spinner on timeout/abort.
  const fetchShipments = useCallback(async (quiet = false, afterMutation = false, force = false) => {
    if (refreshInFlight.current && !force) {
      if (!afterMutation) {
        pendingRefresh.current = true;
        await refreshInFlight.current;
        return;
      }
      await refreshInFlight.current;
    }
    if (!quiet) {
      setRefreshing(true);
      if (!loadedOnce.current) setLoading(true);
    }
    if (force) setFault('');

    const request = (async () => {
      try {
        const next = await getTripsForUser(user, {
          includeHistory: historyRequestedRef.current
        });
        if (alive.current) {
          loadedOnce.current = true;
          setTrips(next);
          setReportSyncTick(t => t + 1);
          setClaimReceipt(id => id && next.some(t => t.id === id && slotForUser(t, user)) ? null : id);
          if (!quiet && !afterMutation) setFault('');

          const nextOngoing = next.filter(t => Boolean(slotForUser(t, user)) && !isCompleted(t));
          const nextActive = nextOngoing.find(t => t.id === selectedIdRef.current) || nextOngoing[0] || null;
          const prev = prevActiveTripRef.current;
          prevActiveTripRef.current = nextActive ? { id: nextActive.id, phase: nextActive.phase } : null;

          if (prev && Date.now() - selfActionAtRef.current > 2000) {
            const prevInNext = next.find(t => t.id === prev.id);
            if (prevInNext && prev.phase === 'waiting' && prevInNext.phase === 'going' && slotForUser(prevInNext, user)) {
              setMessage('Kiriman sudah berangkat.');
            } else if (prevInNext && prevInNext.phase === 'returned' && slotForUser(prevInNext, user)) {
              setScreen('riwayat');
              setExpandedHistory(prevInNext.id);
              setCameraOpen(false); setReportKind(null); setReportTripId(null); setReportNote(''); setReportEvidence(null);
              setMessage('Kiriman selesai. Tiba di gudang tercatat.');
            } else if ((!prevInNext || (prevInNext.phase === 'waiting' && !slotForUser(prevInNext, user))) && !nextActive) {
              setScreen('kiriman');
              setSelectedId(null);
              setCameraOpen(false); setReportKind(null); setReportTripId(null); setReportNote(''); setReportEvidence(null);
              setMessage('Kiriman direset oleh Super Admin.');
            }
          }
        }
      } catch (e) {
        if (alive.current) {
          setFault((e as Error)?.message || 'Gagal memuat jadwal, silakan tekan Coba Lagi.');
        }
        if (afterMutation) throw e;
      } finally {
        if (alive.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })();

    refreshInFlight.current = request;
    try {
      await request;
    } finally {
      if (refreshInFlight.current === request) refreshInFlight.current = null;
      if (pendingRefresh.current && alive.current && !mutationInFlight.current) {
        pendingRefresh.current = false;
        void fetchShipments(true);
      }
    }
  }, [user.id, user.email, user.fullName]);

  useEffect(() => {
    alive.current = true;
    void fetchShipments();
    const poll = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (mutationInFlight.current) {
        pendingRefresh.current = true;
        return;
      }
      void fetchShipments(true);
    };
    const onReportUpdated = () => {
      if (alive.current) setReportSyncTick(t => t + 1);
    };
    const detach = listenCrewChanged(poll);
    const onVisibility = () => { if (document.visibilityState === 'visible') poll(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('driver-report-updated', onReportUpdated);
    const timer = window.setInterval(poll, qa ? 5000 : 15000);
    return () => {
      alive.current = false;
      detach();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('driver-report-updated', onReportUpdated);
      clearInterval(timer);
    };
  }, [fetchShipments, qa]);
  const mine = useMemo(() => trips.filter(t => Boolean(slotForUser(t, user))), [trips, user.id, user.fullName]);
  const claimedDates = useMemo(() => new Set(mine.map(t => t.date).filter(Boolean)), [mine]);
  const ongoing = useMemo(() => mine.filter(t => !isCompleted(t)), [mine]);
  const completed = useMemo(
    () =>
      mine
        .filter(isCompleted)
        .sort((a, b) => String(b.returnedAt || b.date || '').localeCompare(String(a.returnedAt || a.date || ''))),
    [mine]
  );
  const pendingEndKmTrips = useMemo(
    () => completed.filter(t => slotForUser(t, user) === 'driver' && !t.odometerEnd),
    [completed, user]
  );
  const hasActiveAssignment = ongoing.length > 0 || claimReceipt !== null;
  const openTrips = useMemo(() => {
    const list = hasActiveAssignment
      ? ongoing
      : trips.filter(t => !isCompleted(t) && isTodayOrTomorrowTrip(t));
    return [...list].sort((a, b) =>
      a.date === b.date ? a.departureTime.localeCompare(b.departureTime) : a.date.localeCompare(b.date)
    );
  }, [trips, ongoing, hasActiveAssignment]);
  const visibleTrips = useMemo(() => openTrips.filter(t => {
    if (hasActiveAssignment) return true;
    const query = search.trim().toLocaleLowerCase('id-ID');
    return !query || [t.area, t.fleetLabel, t.trackingNumber, t.driver?.name, t.helper?.name].some(v => String(v || '').toLocaleLowerCase('id-ID').includes(query));
  }), [openTrips, search, hasActiveAssignment]);
  const activeTrip = ongoing.find(t => t.id === selectedId) || ongoing[0] || null;
  const activeSlot = activeTrip ? slotForUser(activeTrip, user) : null;
  const reportTrip = reportTripId ? ongoing.find(t => t.id === reportTripId) || null : null;

  const { ongoingSolutionAlerts, activeTripSolutionAlerts, unreadSolutionCount, activeUnreadSolutionCount } = useMemo(() => {
    const serviceReports = driverReportService.getReports();
    const mergeForTrip = (trip: FieldTrip): FieldReport[] => {
      const byId = new Map<string, FieldReport>();
      for (const rep of trip.reports || []) {
        if (rep?.id) byId.set(rep.id, rep);
      }
      for (const sr of serviceReports) {
        if (!sr?.id) continue;
        if (sr.scheduleId !== trip.id && sr.deliveryId !== trip.id) continue;
        const mapped = mapDriverReportToFieldReport(sr);
        const existing = byId.get(mapped.id);
        if (!existing) {
          byId.set(mapped.id, mapped);
        } else {
          const srTime = mapped.solutionAt ? new Date(mapped.solutionAt).getTime() : 0;
          const exTime = existing.solutionAt ? new Date(existing.solutionAt).getTime() : 0;
          const useMappedSolution = Boolean(mapped.solution?.trim()) && (!existing.solution?.trim() || srTime >= exTime);
          const mergedRead =
            srTime > exTime
              ? Boolean(mapped.isReadByCrew || mapped.is_read_by_crew || mapped.driverAcknowledged)
              : exTime > srTime
                ? Boolean(existing.isReadByCrew || existing.is_read_by_crew || existing.driverAcknowledged)
                : Boolean(
                    mapped.isReadByCrew || mapped.is_read_by_crew || mapped.driverAcknowledged ||
                    existing.isReadByCrew || existing.is_read_by_crew || existing.driverAcknowledged
                  );
          byId.set(mapped.id, {
            ...existing,
            ...mapped,
            solution: useMappedSolution ? mapped.solution : existing.solution,
            solutionBy: useMappedSolution ? mapped.solutionBy : existing.solutionBy,
            solutionAt: useMappedSolution ? mapped.solutionAt : existing.solutionAt,
            driverAcknowledged: mergedRead,
            isReadByCrew: mergedRead,
            is_read_by_crew: mergedRead,
            readByCrewName: mergedRead ? (mapped.readByCrewName || existing.readByCrewName) : undefined,
            readByCrewAt: mergedRead ? (mapped.readByCrewAt || mapped.driverAcknowledgedAt || existing.readByCrewAt || existing.driverAcknowledgedAt) : undefined,
            driverAcknowledgedAt: mergedRead ? (mapped.driverAcknowledgedAt || existing.driverAcknowledgedAt) : undefined
          });
        }
      }
      return Array.from(byId.values())
        .filter(r => Boolean(r.solution && r.solution.trim()))
        .sort((a, b) => {
          const aRead = Boolean(a.isReadByCrew || a.is_read_by_crew || a.driverAcknowledged) ? 1 : 0;
          const bRead = Boolean(b.isReadByCrew || b.is_read_by_crew || b.driverAcknowledged) ? 1 : 0;
          if (aRead !== bRead) return aRead - bRead;
          return String(b.solutionAt || b.at || '').localeCompare(String(a.solutionAt || a.at || ''));
        });
    };

    const allOngoingAlerts: Array<{ trip: FieldTrip; report: FieldReport }> = [];
    for (const t of ongoing) {
      for (const rep of mergeForTrip(t)) {
        allOngoingAlerts.push({ trip: t, report: rep });
      }
    }
    const activeAlerts = activeTrip ? mergeForTrip(activeTrip) : [];
    const totalUnread = allOngoingAlerts.filter(
      ({ report }) => !(report.isReadByCrew || report.is_read_by_crew || report.driverAcknowledged)
    ).length;
    const activeUnread = activeAlerts.filter(
      report => !(report.isReadByCrew || report.is_read_by_crew || report.driverAcknowledged)
    ).length;

    return {
      ongoingSolutionAlerts: allOngoingAlerts,
      activeTripSolutionAlerts: activeAlerts,
      unreadSolutionCount: totalUnread,
      activeUnreadSolutionCount: activeUnread
    };
  }, [ongoing, activeTrip, reportSyncTick]);
  const claimTarget = trips.find(t => t.id === claimId);
  const claimEnabled = qa || canClaimLive();
  const claimAllowed = claimEnabled && !hasActiveAssignment;
  const claimTargetSameDayLocked = Boolean(claimTarget?.date && claimedDates.has(claimTarget.date) && !slotForUser(claimTarget, user));
  const claimPositionAvailable = Boolean(claimTarget && claimPosition && claimTarget.phase === 'waiting' && !claimTarget[claimPosition] && !slotForUser(claimTarget,user) && claimAllowed && !claimTargetSameDayLocked);
  useEffect(() => {
    if (hasActiveAssignment) { setClaimId(null); setClaimPosition(null); setSearch(''); }
  }, [hasActiveAssignment]);
  const branchText = useMemo(() => {
    const ids = Array.from(new Set(trips.map(t => t.branchId)));
    return ids.length === 1 ? (ids[0] === 'cab-sidoarjo' ? 'Sidoarjo' : ids[0] === 'cab-banyuwangi' ? 'Nusantara' : '') : '';
  }, [trips]);
  const modalOpen = Boolean(claimId || taskConfirm || accountOpen || cameraOpen || inspectionCameraKey || photoModal);
  useEffect(() => { main.current?.scrollTo({top:0, behavior:'instant'}); }, [screen, selectedId, reportKind]);
  useEffect(() => { setKmValue(''); }, [activeTrip?.id]);
  useEffect(() => { if (!reportTrip || screen !== 'laporan') setCameraOpen(false); }, [reportTrip?.id, screen]);
  useEffect(() => { if (!taskConfirm || taskConfirm.kind !== 'inspection') setInspectionCameraKey(null); }, [taskConfirm]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 2500);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    return formKirimStore.subscribe(() => setFormKirimTick(t => t + 1));
  }, []);

  const tripManifestSuggestions = useMemo(() => {
    const records = formKirimStore.getAll();
    const targetArea = String(reportTrip?.area || activeTrip?.area || '').toLowerCase();
    const targetDate = String(reportTrip?.date || activeTrip?.date || '').slice(0, 10);
    const areaWords = targetArea.split(/[^a-z0-9]+/).filter(w => w.length >= 3);

    const matching = records.filter(r => {
      const rArea = String(r.areaKirim || r.storeName || '').toLowerCase();
      const dateMatch = targetDate && r.tanggalKirim === targetDate;
      const areaMatch = areaWords.some(w => rArea.includes(w));
      return (dateMatch && areaMatch) || areaMatch;
    });
    const pool = matching.length > 0 ? matching : records;
    const customerSet = new Set<string>();
    const itemsList: FormKirimInvoiceItem[] = [];
    pool.forEach(r => {
      (r.invoiceItems || []).forEach(it => {
        if (it.namaPelanggan) customerSet.add(it.namaPelanggan.trim());
        itemsList.push(it);
      });
    });
    return {
      customers: Array.from(customerSet).slice(0, 12),
      invoices: itemsList.slice(0, 40)
    };
  }, [formKirimTick, reportTrip?.area, reportTrip?.date, activeTrip?.area, activeTrip?.date]);

  const resetReport = () => {
    setCameraOpen(false);
    setCameraTarget('default');
    setReportKind(null);
    setReportTripId(null);
    setReportNote('');
    setReportEvidence(null);
    setFuelLocation('Farly');
    setFuelUrgentReason('');
    setBbmPhotos([]);
    setBbmExifGps(null);
    setKendalaSubType('jalan_rute');
    setOutletName('');
    setReturInvoice('');
    setReturItemName('');
    setReturQty('');
    setReturFakturEvidence(null);
    setReturBarangEvidence(null);
    setCompressingPhoto(false);
    setPhotoCompressionInfo('');
  };
  const clearNotice = () => { setMessage(''); setFault(''); };
  const nav = (next: Screen) => {
    setScreen(next);
    resetReport();
    clearNotice();
    main.current?.scrollTo({ top: 0 });
    if (next === 'riwayat' && !historyRequestedRef.current) {
      historyRequestedRef.current = true;
      void fetchShipments(true);
    } else if (next === 'kiriman' || next === 'tugas' || next === 'laporan') {
      void fetchShipments(true);
    }
  };
  const choose = (id: string, next: Screen = 'tugas') => { setSelectedId(id); setScreen(next); resetReport(); clearNotice(); };
  const invoke = async (
    fn: () => Promise<void>,
    success: string,
    after?: () => void,
    optimisticUpdate?: () => (() => void) | void,
    timeoutMs = 10000
  ) => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    selfActionAtRef.current = Date.now();
    setBusy(true);
    clearNotice();
    const rollback = optimisticUpdate?.();
    let timer: number | undefined;
    try {
      await Promise.race([
        fn(),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(
            () => reject(new Error(`Koneksi lambat (batas waktu ${timeoutMs}ms). Data formulir tetap aman, silakan tekan Coba Lagi.`)),
            timeoutMs
          );
        })
      ]);
      after?.();
      setMessage(success);
      void fetchShipments(true, true).catch(() => {});
    } catch (e) {
      rollback?.();
      setFault((e as Error)?.message || 'Gagal menyimpan. Tekan Coba Lagi.');
    } finally {
      if (timer !== undefined) window.clearTimeout(timer);
      mutationInFlight.current = false;
      setBusy(false);
    }
  };
  const closeClaim = () => { if (mutationInFlight.current) return; setClaimId(null); setClaimPosition(null); clearNotice(); };
  const submitClaim = () => {
    if (!claimId || !claimPosition || !claimPositionAvailable || busy || mutationInFlight.current) return;
    const id = claimId, slot = claimPosition;
    const optimisticMember = { id: `crw-${user.id}`, name: user.fullName || user.email || 'Kru AKK' };
    void invoke(
      () => claimTrip(user, id, slot),
      'Kiriman berhasil diambil.',
      () => {
        setClaimReceipt(id);
        setClaimId(null);
        setClaimPosition(null);
        choose(id);
      },
      () => {
        const snapshot = trips;
        setTrips(prev =>
          prev.map(t => (t.id === id ? { ...t, [slot]: optimisticMember } : t))
        );
        return () => setTrips(snapshot);
      },
      10000
    );
  };
  const resetInspectionForm = () => {
    setInspectionStatuses({});
    setInspectionPhotos({});
    setInspectionCameraKey(null);
  };
  const openTaskConfirm = (kind: 'inspection' | 'waybill') => {
    if (!activeTrip || busy || (kind === 'inspection' ? activeTrip.inspectionDone : activeTrip.waybillValidated)) return;
    if (kind === 'inspection' && !activeTrip.odometerStart) {
      setFault('Isi KM awal terlebih dahulu sebelum mengisi checklist kendaraan.');
      return;
    }
    clearNotice();
    if (kind === 'inspection') {
      resetInspectionForm();
    }
    setTaskConfirm({ tripId: activeTrip.id, kind });
  };
  const openReport = (kind: WorkAction) => {
    if (!activeTrip || !activeSlot || busy || !WORK_FOR_SLOT[activeSlot].includes(kind)) return;
    resetReport(); clearNotice(); setReportTripId(activeTrip.id); setReportKind(kind); setScreen('laporan');
    if (kind === 'form_kirim' || kind === 'toko' || kind === 'retur') {
      void formKirimStore.hydrateFromServer(true);
    }
  };
  const startCamera = (target: 'default' | 'bbm' | 'retur_faktur' | 'retur_barang' = 'default') => {
    if (!reportTrip || !reportKind || busy) return;
    clearNotice();
    setCameraTarget(target);
    setCameraOpen(true);
  };
  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'default' | 'bbm' | 'retur_faktur' | 'retur_barang'
  ) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    clearNotice();
    setCompressingPhoto(true);
    setPhotoCompressionInfo('');
    try {
      if (target === 'bbm') {
        const remaining = Math.max(0, 6 - bbmPhotos.length);
        const picked = files.slice(0, remaining);
        const created: CameraEvidence[] = [];
        let totalCompressedBytes = 0;
        let totalOriginalBytes = 0;
        let detectedExifGps: { latitude: number; longitude: number } | null = bbmExifGps;
        for (const f of picked) {
          const [compressed, exifMeta] = await Promise.all([
            compressImageForUpload(f, {
              maxWidth: 1024,
              maxHeight: 1024,
              quality: 0.72,
              maxTargetBytes: 200 * 1024
            }),
            extractExifFromFile(f).catch(() => null)
          ]);
          if (exifMeta?.gps) {
            detectedExifGps = exifMeta.gps;
          }
          totalCompressedBytes += compressed.compressedBytes;
          totalOriginalBytes += compressed.originalBytes;
          created.push(
            await buildEvidenceFromPhoto(
              compressed.dataUrl,
              liveBbmGpsFix,
              exifMeta?.gps || detectedExifGps
            )
          );
        }
        if (detectedExifGps) {
          setBbmExifGps(detectedExifGps);
        }
        setBbmPhotos(prev => [...prev, ...created].slice(0, 6));
        setPhotoCompressionInfo(
          `${created.length} foto dikompresi: ${formatBytesKb(totalCompressedBytes)} (dari ${formatBytesKb(totalOriginalBytes)})`
        );
      } else {
        const compressed = await compressImageForUpload(files[0], {
          maxWidth: 1024,
          maxHeight: 1024,
          quality: 0.72,
          maxTargetBytes: 200 * 1024
        });
        const ev = await buildEvidenceFromPhoto(compressed.dataUrl);
        if (target === 'retur_faktur') setReturFakturEvidence(ev);
        else if (target === 'retur_barang') setReturBarangEvidence(ev);
        else setReportEvidence(ev);
        setPhotoCompressionInfo(
          `Foto siap kirim: ${formatBytesKb(compressed.compressedBytes)} (dari ${formatBytesKb(compressed.originalBytes)})`
        );
      }
    } catch (err: any) {
      setFault(err?.message || 'Gagal memproses foto unggahan.');
    } finally {
      setCompressingPhoto(false);
    }
  };
  const applyOptimisticReport = (
    targetTrip: FieldTrip,
    kind: WorkAction,
    noteText: string,
    outlet?: string,
    hasPhotoFlag = true
  ) => {
    const snapshot = trips;
    const optimisticId = `opt-rep-${Date.now()}`;
    const optimisticReport: FieldReport = {
      id: optimisticId,
      type: kind,
      note: noteText,
      by: user.fullName || user.email || 'Kru AKK',
      at: new Date().toISOString(),
      areaName: targetTrip.area,
      customerOutletName: outlet,
      status: kind === 'kendala' || kind === 'retur' ? 'pending' : 'verified',
      hasPhoto: hasPhotoFlag,
      has_photo: hasPhotoFlag
    };
    setTrips(prev =>
      prev.map(t =>
        t.id === targetTrip.id
          ? { ...t, reports: [optimisticReport, ...(t.reports || [])] }
          : t
      )
    );
    return () => setTrips(snapshot);
  };

  const sendReport = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTrip || !reportKind || !slotForUser(reportTrip, user) || busy || cameraOpen) return;
    if (reportKind === 'form_kirim') return;

    if (reportKind === 'bbm') {
      const effectiveNote = reportNote.trim().length >= 3
        ? reportNote.trim()
        : `Pengisian BBM Solar di ${fuelLocation}`;
      if (fuelLocation === 'SPBU Lain (Urgent)' && fuelUrgentReason.trim().length < 3) {
        setFault('Alasan pengisian di SPBU Lain (Urgent) wajib diisi minimal 3 huruf.');
        return;
      }
      const primaryEv = bbmPhotos[0] || reportEvidence;
      const invalid = validateCameraEvidence(primaryEv);
      if (!primaryEv || invalid) {
        setFault(invalid || 'Unggah atau ambil minimal 1 foto bukti BBM terlebih dahulu.');
        return;
      }
      const allPhotos = bbmPhotos.length > 0 ? bbmPhotos.map(p => p.photo) : [primaryEv.photo];
      const tripSnap = reportTrip;
      const effectiveBbmGps = liveBbmGpsFix || primaryEv.gps;
      void invoke(
        () =>
          submitWorkReport(user, tripSnap.id, 'bbm', effectiveNote, primaryEv, {
            fuelLocation,
            fuelUrgentReason: fuelLocation === 'SPBU Lain (Urgent)' ? fuelUrgentReason.trim() : undefined,
            photoUrls: allPhotos,
            tripSnapshot: tripSnap,
            accurateGps: effectiveBbmGps,
            exifGps: bbmExifGps
          }),
        'Laporan pengisian BBM tersimpan.',
        resetReport,
        () => applyOptimisticReport(tripSnap, 'bbm', effectiveNote),
        10000
      );
      return;
    }

    if (reportKind === 'toko') {
      if (outletName.trim().length < 2) {
        setFault('Nama pelanggan / toko wajib diisi.');
        return;
      }
      if (reportNote.trim().length < 3) {
        setFault('Keterangan kunjungan toko minimal 3 huruf.');
        return;
      }
      const invalid = validateCameraEvidence(reportEvidence);
      if (!reportEvidence || invalid) {
        setFault(invalid || 'Ambil atau unggah foto bukti di toko terlebih dahulu.');
        return;
      }
      const tripSnap = reportTrip;
      const cleanOutletVal = outletName.trim();
      const cleanNoteVal = reportNote.trim();
      void invoke(
        () =>
          submitWorkReport(user, tripSnap.id, 'toko', cleanNoteVal, reportEvidence, {
            customerOutletName: cleanOutletVal,
            tripSnapshot: tripSnap
          }),
        'Absen Toko berhasil tersimpan.',
        resetReport,
        () => applyOptimisticReport(tripSnap, 'toko', cleanNoteVal, cleanOutletVal),
        10000
      );
      return;
    }

    if (reportKind === 'retur') {
      if (outletName.trim().length < 2) {
        setFault('Nama pelanggan untuk retur barang wajib diisi.');
        return;
      }
      if (returItemName.trim().length < 2) {
        setFault('Nama item barang retur wajib diisi.');
        return;
      }
      if (reportNote.trim().length < 3) {
        setFault('Keterangan retur minimal 3 huruf.');
        return;
      }
      const evFaktur = returFakturEvidence;
      const evBarang = returBarangEvidence;
      const invalidFaktur = validateCameraEvidence(evFaktur);
      const invalidBarang = validateCameraEvidence(evBarang);
      if (!evFaktur || invalidFaktur) {
        setFault(invalidFaktur || 'Foto Faktur retur wajib diambil atau diunggah.');
        return;
      }
      if (!evBarang || invalidBarang) {
        setFault(invalidBarang || 'Foto Barang retur wajib diambil atau diunggah.');
        return;
      }
      const tripSnap = reportTrip;
      const cleanOutletVal = outletName.trim();
      const cleanNoteVal = reportNote.trim();
      void invoke(
        () =>
          submitWorkReport(user, tripSnap.id, 'retur', cleanNoteVal, evFaktur, {
            customerOutletName: cleanOutletVal,
            invoiceNumber: returInvoice.trim() || undefined,
            issueItemName: returItemName.trim(),
            issueQty: returQty.trim() || undefined,
            photoUrls: [evFaktur.photo, evBarang.photo],
            tripSnapshot: tripSnap
          }),
        'Laporan Retur Barang (Foto Faktur & Barang) tersimpan.',
        resetReport,
        () => applyOptimisticReport(tripSnap, 'retur', cleanNoteVal, cleanOutletVal),
        10000
      );
      return;
    }

    // Kendala
    if (reportNote.trim().length < 3) {
      setFault('Keterangan kendala minimal 3 huruf.');
      return;
    }
    const invalid = validateCameraEvidence(reportEvidence);
    if (!reportEvidence || invalid) {
      setFault(invalid || 'Ambil atau unggah foto kendala terlebih dahulu.');
      return;
    }
    const kind = reportKind;
    const evidence = reportEvidence;
    const tripSnap = reportTrip;
    const cleanNoteVal = reportNote.trim();
    const optOutlet = kendalaSubType === 'antri_customer' && outletName.trim() ? outletName.trim() : undefined;
    void invoke(
      () =>
        submitWorkReport(user, tripSnap.id, kind, cleanNoteVal, evidence, {
          kendalaSubType,
          customerOutletName: optOutlet,
          tripSnapshot: tripSnap
        }),
      'Laporan kendala tersimpan & diteruskan ke SPV.',
      resetReport,
      () => applyOptimisticReport(tripSnap, kind, cleanNoteVal, optOutlet),
      10000
    );
  };
  const saveKm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTrip || activeSlot !== 'driver' || activeTrip.odometerStart) return;
    const targetId = activeTrip.id;
    const parsedStart = Number(kmValue);
    void invoke(
      () => recordKm(user, targetId, kmValue),
      'KM awal tersimpan.',
      () => setKmValue(''),
      () => {
        if (!Number.isFinite(parsedStart) || parsedStart <= 0) return;
        const snapshot = trips;
        setTrips(prev =>
          prev.map(t => (t.id === targetId ? { ...t, odometerStart: String(parsedStart) } : t))
        );
        return () => setTrips(snapshot);
      },
      10000
    );
  };
  const saveEndKm = (trip: FieldTrip, e: React.FormEvent) => {
    e.preventDefault();
    if (slotForUser(trip, user) !== 'driver' || trip.odometerEnd) return;
    const rawValue = endKmByTrip[trip.id] || '';
    const minStartKm = Number(trip.odometerStart || 0);
    const parsedEnd = Number(rawValue);
    void invoke(
      () => recordEndKm(user, trip.id, rawValue, minStartKm),
      'KM akhir tersimpan. Jarak tempuh otomatis tercatat di Rekap KM & BBM.',
      () =>
        setEndKmByTrip(prev => {
          const next = { ...prev };
          delete next[trip.id];
          return next;
        }),
      () => {
        if (!Number.isFinite(parsedEnd) || parsedEnd <= minStartKm) return;
        const snapshot = trips;
        setTrips(prev =>
          prev.map(t => (t.id === trip.id ? { ...t, odometerEnd: String(parsedEnd) } : t))
        );
        return () => setTrips(snapshot);
      },
      10000
    );
  };
  const handleMove = (phase: 'going' | 'returned') => {
    if (!activeTrip || !activeSlot) return;
    const targetId = activeTrip.id;
    const nowIso = new Date().toISOString();
    void invoke(
      () => moveTrip(user, targetId, phase),
      phase === 'going' ? 'Dalam perjalanan tercatat.' : 'Tiba di Gudang / Selesai tercatat.',
      phase === 'returned'
        ? () => {
            setScreen('riwayat');
            setExpandedHistory(targetId);
            resetReport();
          }
        : undefined,
      () => {
        const snapshot = trips;
        setTrips(prev =>
          prev.map(t =>
            t.id === targetId
              ? {
                  ...t,
                  phase,
                  schedule: t.schedule
                    ? { ...t.schedule, status: phase === 'going' ? 'in_transit' : 'delivered' }
                    : t.schedule,
                  ...(phase === 'going' ? { departedAt: nowIso } : { returnedAt: nowIso })
                }
              : t
          )
        );
        return () => setTrips(snapshot);
      },
      10000
    );
  };
  const inspectionEntries = useMemo<InspectionChecklistEntry[]>(() =>
    VEHICLE_CHECKLIST_ITEMS.map(item => {
      const evidence = item.requiresPhoto ? inspectionPhotos[item.key] : undefined;
      const chosen = inspectionStatuses[item.key] || '';
      return {
        key: item.key,
        label: item.label,
        status: chosen,
        checked: Boolean(chosen),
        requiresPhoto: item.requiresPhoto,
        ...(item.requiresPhoto ? {
          photo: evidence?.photo,
          photoAttached: Boolean(evidence?.photo),
          capturedAt: evidence?.capturedAt,
          gps: evidence?.gps
        } : {})
      };
    }),
    [inspectionStatuses, inspectionPhotos]
  );
  const inspectionAnsweredCount = useMemo(
    () => VEHICLE_CHECKLIST_ITEMS.filter(item => Boolean(inspectionStatuses[item.key])).length,
    [inspectionStatuses]
  );
  const inspectionPhotoTotal = useMemo(
    () => VEHICLE_CHECKLIST_ITEMS.filter(item => item.requiresPhoto).length,
    []
  );
  const inspectionPhotoCount = useMemo(
    () => VEHICLE_CHECKLIST_ITEMS.filter(item => item.requiresPhoto && Boolean(inspectionPhotos[item.key]?.photo)).length,
    [inspectionPhotos]
  );
  const inspectionValidationError = useMemo(
    () => validateVehicleChecklist(inspectionEntries),
    [inspectionEntries]
  );
  const activeInspectionCamItem = inspectionCameraKey
    ? VEHICLE_CHECKLIST_ITEMS.find(item => item.key === inspectionCameraKey) || null
    : null;
  const saveCheck = (departureData?: DepartureValidationData) => {
    if (!taskConfirm) return;
    const target = ongoing.find(t=>t.id===taskConfirm.tripId);
    const slot = target ? slotForUser(target,user) : null;
    if (!target || slot !== (taskConfirm.kind === 'inspection' ? 'driver' : 'helper')) {setFault('Tugas tidak tersedia. Muat ulang jadwal.');return;}
    if (taskConfirm.kind === 'inspection') {
      if (!target.odometerStart) {
        setFault('Isi KM awal terlebih dahulu sebelum mengisi pemeriksaan armada.');
        return;
      }
      const err = validateVehicleChecklist(inspectionEntries);
      if (err) {
        setFault(err);
        return;
      }
      const targetTripId = taskConfirm.tripId;
      void invoke(
        () => markTask(user, targetTripId, 'inspection', inspectionEntries),
        'Pemeriksaan & foto armada tersimpan.',
        () => { setTaskConfirm(null); resetInspectionForm(); },
        () => {
          const snapshot = trips;
          setTrips(prev =>
            prev.map(t =>
              t.id === targetTripId
                ? { ...t, inspectionDone: true, inspectionChecklist: inspectionEntries }
                : t
            )
          );
          return () => setTrips(snapshot);
        },
        10000
      );
      return;
    }
    if (!departureData) return;
    const targetTripId = taskConfirm.tripId;
    void invoke(
      () => markTask(user, targetTripId, 'waybill', undefined, departureData),
      'Form Keluar & 4 TTD tersimpan.',
      () => setTaskConfirm(null),
      () => {
        const snapshot = trips;
        setTrips(prev =>
          prev.map(t =>
            t.id === targetTripId
              ? { ...t, waybillValidated: true, departureValidation: departureData }
              : t
          )
        );
        return () => setTrips(snapshot);
      },
      10000
    );
  };
  const notice = fault ? (
    <div className="cv66-notice cv66-notice--error" role="alert">
      <CloudOff size={18}/>
      <span>{fault}</span>
      <button
        type="button"
        onClick={() => { setFault(''); void fetchShipments(false, false, true); }}
        className="cv75-retry-btn ml-auto mr-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
      >
        Coba Lagi
      </button>
      <button type="button" aria-label="Tutup pesan" onClick={()=>setFault('')}><X size={17}/></button>
    </div>
  ) : message ? <div className="cv66-notice cv66-notice--success" role="status"><CheckCircle2 size={18}/><span>{message}</span><button type="button" aria-label="Tutup pesan" onClick={()=>setMessage('')}><X size={17}/></button></div> : null;
  const tripPicker = ongoing.length > 1 && activeTrip ? <label className="cv66-picker"><span>Kiriman</span><select aria-label="Pilih kiriman" value={activeTrip.id} disabled={busy} onChange={e=>{setSelectedId(e.target.value);setKmValue('');resetReport();clearNotice();}}>{ongoing.map(t=><option key={t.id} value={t.id}>{t.area} - {shortDate(t.date)}</option>)}</select><ChevronDown size={17}/></label> : null;

  const handleAcknowledgeSolution = (reportId: string) => {
    const nowIso = new Date().toISOString();
    const actorName = user.fullName || user.email || 'Kru AKK';
    void invoke(
      () => acknowledgeSolution(user, reportId),
      'Solusi kendala ditandai sudah dibaca & dipahami.',
      () => setReportSyncTick(t => t + 1),
      () => {
        const snapshot = trips;
        setTrips(prev =>
          prev.map(t => ({
            ...t,
            reports: (t.reports || []).map(r =>
              r.id === reportId
                ? {
                    ...r,
                    driverAcknowledged: true,
                    driverAcknowledgedAt: nowIso,
                    isReadByCrew: true,
                    is_read_by_crew: true,
                    readByCrewName: actorName,
                    readByCrewAt: nowIso
                  }
                : r
            )
          }))
        );
        return () => setTrips(snapshot);
      },
      10000
    );
  };

  const openReportPhotoOnDemand = async (report: FieldReport, title: string) => {
    if (report.photo || (Array.isArray(report.photoUrls) && report.photoUrls.length > 0)) {
      const urls = report.photoUrls && report.photoUrls.length > 0 ? report.photoUrls : report.photo ? [report.photo] : [];
      setPhotoModal({ title, urls, loading: false });
      return;
    }
    setPhotoModal({ title, urls: [], loading: true });
    try {
      const res = await fetchPortalPhoto('report', report.id);
      setPhotoModal({
        title,
        urls: res.photoUrls,
        loading: false,
        error: res.photoUrls.length === 0 ? 'Foto tidak ditemukan di server.' : undefined
      });
    } catch (err: any) {
      setPhotoModal({ title, urls: [], loading: false, error: err?.message || 'Gagal memuat foto.' });
    }
  };

  const renderSolutionAlertsPanel = (
    items: Array<{ trip: FieldTrip; report: FieldReport }>,
    title = 'Solusi Kendala dari SPV'
  ) => {
    if (items.length === 0) return null;
    const unreadHere = items.filter(
      ({ report }) => !(report.isReadByCrew || report.is_read_by_crew || report.driverAcknowledged)
    ).length;
    return (
      <section className="cv76-sol-panel" aria-label={title}>
        <div className="cv76-sol-header">
          <div className="cv76-sol-title-row">
            <span className={`cv76-sol-icon ${unreadHere > 0 ? 'cv76-sol-icon--unread' : ''}`}>
              <BellRing size={17}/>
            </span>
            <div>
              <h2 className="cv66-section-title">{title}</h2>
              <span className="cv76-sol-meta">
                {unreadHere > 0 ? `${unreadHere} arahan baru perlu dibaca kru` : 'Semua arahan SPV sudah dipahami'}
              </span>
            </div>
          </div>
          <span className={`cv75-badge ${unreadHere > 0 ? 'cv75-badge--rose' : 'cv75-badge--green'}`}>
            {unreadHere > 0 ? `${unreadHere} Baru` : 'Sudah Dibaca'}
          </span>
        </div>

        <div className="cv76-sol-list">
          {items.map(({ trip, report }) => {
            const isRead = Boolean(report.isReadByCrew || report.is_read_by_crew || report.driverAcknowledged);
            const isQueue = Boolean(report.customerQueueStatus) || /antri/i.test(report.note || '');
            const kindLabel = isQueue ? 'Antri Customer' : WORK_LABELS[report.type] || 'Kendala Jalan';
            const areaLabel = report.areaName || trip.area;
            const outletSuffix = report.customerOutletName ? ` - ${report.customerOutletName}` : '';
            const statusLabel =
              report.status === 'verified' || report.status === 'resolved'
                ? 'Selesai'
                : report.status === 'follow_up'
                  ? 'Diproses'
                  : 'Pending';
            const statusClass =
              report.status === 'verified' || report.status === 'resolved'
                ? 'cv75-badge--green'
                : report.status === 'follow_up'
                  ? 'cv75-badge--amber'
                  : 'cv75-badge--slate';
            const readAt = report.readByCrewAt || report.driverAcknowledgedAt;

            return (
              <article
                key={`${trip.id}:${report.id}`}
                className={`cv76-sol-card ${!isRead ? 'cv76-sol-card--unread' : ''}`}
              >
                <div className="cv76-sol-card-top">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="cv76-sol-cat">
                      {kindLabel} • {areaLabel}{outletSuffix}
                    </div>
                    <div className="cv76-sol-meta">
                      Pelapor: {report.by || '-'}{report.byRole ? ` (${report.byRole})` : ''} · {formatSolutionWib(report.at)}
                    </div>
                  </div>
                  <span className={`cv75-badge ${statusClass}`}>{statusLabel}</span>
                </div>

                <div className="cv76-sol-box">
                  <div className="flex items-center justify-between gap-2">
                    <span className="cv76-sol-box-label">Keterangan Kendala</span>
                    {(report.hasPhoto || report.has_photo || report.photoAttached || report.photo) && (
                      <button
                        type="button"
                        onClick={() => void openReportPhotoOnDemand(report, `Foto ${kindLabel} · ${areaLabel}`)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-600 hover:bg-slate-50 shadow-none"
                      >
                        <Camera size={12}/>
                        <span>Lihat Foto</span>
                      </button>
                    )}
                  </div>
                  <p className="cv76-sol-text">{report.note || '-'}</p>
                </div>

                <div className={`cv76-sol-box ${isRead ? 'cv76-sol-box--done' : 'cv76-sol-box--spv'}`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="cv76-sol-box-label">Solusi dari SPV</span>
                    <span className="cv76-sol-meta">
                      {report.solutionBy || 'SPV Logistik'} · Masuk {formatSolutionWib(report.solutionAt || report.at)}
                    </span>
                  </div>
                  <p className="cv76-sol-text cv76-sol-text--spv">"{report.solution}"</p>
                </div>

                {!isRead ? (
                  <button
                    type="button"
                    className="cv76-sol-ack-btn"
                    disabled={busy}
                    onClick={() => handleAcknowledgeSolution(report.id)}
                  >
                    <CheckCircle2 size={15}/>
                    <span>Tandai Sudah Dibaca / Dipahami</span>
                  </button>
                ) : (
                  <div className="cv76-sol-read-pill">
                    <CheckCircle2 size={14}/>
                    <span>
                      Sudah Dibaca / Dipahami
                      {report.readByCrewName ? ` · ${report.readByCrewName}` : ''}
                      {readAt ? ` (${formatSolutionWib(readAt)})` : ''}
                    </span>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    );
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div id="akk-crew-v66" className="cv66-root" data-testid="akk-crew-field-v65" data-version="71">
      <div className="cv66-shell">
        <header className="cv66-header"><div className="cv66-brand"><span className="cv66-brand-icon"><CrewArt name="truck" size={37}/></span><div className="cv66-brand-text"><span className="cv66-brand-title">AKK Pengiriman</span>{(qa || branchText) && <span className="cv66-brand-sub">{qa ? 'Simulasi' : branchText}</span>}</div></div>
          <div className="cv66-header-actions"><button type="button" aria-label="Muat ulang jadwal" disabled={refreshing || busy} onClick={()=>void fetchShipments(false, false, true)} className="cv66-icon-button"><RefreshCw size={20} className={refreshing ? 'cv66-spin' : ''}/></button><button type="button" aria-label="Akun" disabled={busy} onClick={()=>{clearNotice();setAccountOpen(true);}} className="cv66-avatar">{initials(user.fullName)}</button></div>
        </header>
        {!modalOpen && loadedOnce.current && notice}
        <main ref={main} className="cv66-main" id="akk-crew-main-content" aria-busy={loading}>
          {(loading && !loadedOnce.current) ? (
            <div className="cv75-error-card bg-white border border-slate-200 rounded-xl p-6 text-center flex flex-col items-center justify-center gap-3 my-4" role="status">
              <LoaderCircle size={28} className="cv66-spin text-blue-600"/>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-900">Memuat kiriman...</p>
                <p className="text-xs text-slate-500">Mengambil data jadwal kiriman terbaru.</p>
              </div>
            </div>
          ) : !loadedOnce.current ? (
            <div className="cv75-error-card bg-white border border-slate-200 rounded-xl p-6 text-center flex flex-col items-center justify-center gap-3 my-4" role="alert">
              <div className="w-11 h-11 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
                <CloudOff size={22}/>
              </div>
              <div className="space-y-1 max-w-xs">
                <h2 className="text-base font-bold text-slate-900">Gagal Memuat Kiriman</h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {fault || 'Koneksi terganggu atau melewati batas waktu. Periksa sinyal Anda lalu tekan Coba Lagi.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void fetchShipments(false, false, true)}
                className="cv75-retry-btn inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-sm font-semibold transition-colors"
              >
                <RefreshCw size={16}/>
                <span>Coba Lagi</span>
              </button>
            </div>
          ) :
          <AnimatePresence mode="wait" initial={false}>
            <motion.div className="cv66-screen" key={screen} initial={reduced ? false : {opacity:0,y:8}} animate={{opacity:1,y:0}} exit={reduced ? {opacity:1} : {opacity:0,y:-3}} transition={{duration:reduced ? 0 : .19,ease:[.2,.7,.3,1]}}>
              {screen === 'kiriman' && <>
                <Heading title={hasActiveAssignment ? "Kiriman Aktif" : "Kiriman"}/>
                {hasActiveAssignment && <p className="cv66-meta">Selesaikan kiriman ini untuk mengambil kiriman berikutnya.</p>}
                {hasActiveAssignment && (() => {
                  const candidates = trips.filter(t => !isCompleted(t) && t.phase === 'waiting' && !slotForUser(t, user) && (!t.driver || !t.helper));
                  const targetId = overrideTargetId || candidates[0]?.id || '';
                  return <section className="cv66-panel" style={{background:'#fff',border:'1px solid #e2e8f0',padding:14,borderRadius:14,marginBottom:12}}>
                    <strong>Perlu mengambil kiriman lain?</strong>
                    <p className="cv66-meta">Ajukan izin kepada SPV Logistik atau Super Admin. Pengambilan tetap diblokir sampai disetujui.</p>
                    {candidates.length > 0 ? <>
                      <label className="cv66-meta" htmlFor="crew-override-target">Jadwal yang diminta</label>
                      <select id="crew-override-target" value={targetId} onChange={e=>setOverrideTargetId(e.target.value)} style={{width:'100%',padding:10,border:'1px solid #e2e8f0',borderRadius:10,background:'#fff'}}>
                        {candidates.map(t=><option key={t.id} value={t.id}>{t.area} • {t.date}</option>)}
                      </select>
                      <label className="cv66-meta" htmlFor="crew-override-reason">Alasan singkat</label>
                      <textarea id="crew-override-reason" value={overrideReason} onChange={e=>setOverrideReason(e.target.value)} maxLength={500} placeholder="Tuliskan alasan pengambilan kiriman berikutnya..." style={{width:'100%',minHeight:76,padding:10,border:'1px solid #e2e8f0',borderRadius:10}}/>
                      {overrideStatus === 'pending' ? <button type="button" disabled className="cv66-button" style={{width:'100%',background:'#fff',border:'1px solid #e2e8f0',color:'#2563eb'}}>Menunggu Izin SPV Logistik / Super Admin</button> :
                        <button type="button" disabled={overrideBusy || overrideReason.trim().length < 5} onClick={async()=>{setOverrideBusy(true);try{await requestCrewOverride(targetId,overrideReason);setOverrideStatus('pending');setOverrideReason('');}catch(e:any){setFault(e?.message||'Gagal mengajukan izin.');}finally{setOverrideBusy(false);}}} style={{width:'100%',padding:11,border:'1px solid #e2e8f0',borderRadius:10,background:'#fff',color:'#2563eb',fontWeight:600}}>Ajukan Izin Ambil Kiriman</button>}
                      <button type="button" onClick={async()=>{const s=await getCrewOverrideState(targetId);setOverrideStatus(s?.status==='approved'?'approved':s?.status==='pending'?'pending':'');}} style={{marginTop:8,color:'#475569',fontSize:12}}>Periksa status izin</button>
                      {overrideStatus === 'approved' && <p style={{color:'#2563eb',fontWeight:600}}>Izin disetujui. Silakan ambil jadwal yang diminta.</p>}
                    </> : <p className="cv66-meta">Belum ada jadwal lain yang tersedia untuk diajukan.</p>}
                  </section>;
                })()}
                {renderSolutionAlertsPanel(ongoingSolutionAlerts, 'Notifikasi Solusi Kendala dari SPV')}
                {!hasActiveAssignment && (openTrips.length > 0 || search) && <label className="cv66-search"><Search size={20}/><input aria-label="Cari kiriman" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Cari area atau armada"/>{search && <button type="button" aria-label="Hapus pencarian" onClick={()=>setSearch('')}><X size={18}/></button>}</label>}
                {!claimEnabled && visibleTrips.some(t=>t.phase==='waiting' && (!t.driver || !t.helper) && !slotForUser(t,user)) && <div className="cv66-required">Pengambilan kiriman belum aktif di server.</div>}
                {visibleTrips.length ? visibleTrips.map(t => {
                  const lockedSameDay = Boolean(t.date && claimedDates.has(t.date) && !slotForUser(t, user));
                  return <TripCard key={t.id} trip={t} mine={slotForUser(t,user)} claimAllowed={claimAllowed} sameDayLocked={lockedSameDay} busy={busy} onOpen={()=>choose(t.id)} onClaim={()=>{if (!claimAllowed || lockedSameDay || busy) return; clearNotice();setClaimPosition(null);setClaimId(t.id);}}/>;
                }) : <Empty icon={Truck} title={hasActiveAssignment ? 'Kiriman tersimpan' : search ? 'Kiriman tidak ditemukan' : 'Belum ada kiriman hari ini & besok'} detail={hasActiveAssignment ? 'Muat ulang untuk menampilkan kiriman aktif.' : search ? undefined : 'Jadwal hari ini dan besok dari Admin akan muncul di sini.'} action={hasActiveAssignment ? {label:'Muat Ulang',run:()=>void fetchShipments(false, false, true)} : undefined}/>}
              </>}
              {screen === 'tugas' && <>
                <Heading title="Tugas"/>
                {!activeTrip || !activeSlot ? (
                  <>
                    {pendingEndKmTrips.length > 0 && (() => {
                      const target = pendingEndKmTrips[0];
                      const startNum = Number(target.odometerStart || 0);
                      const draftVal = endKmByTrip[target.id] || '';
                      const draftNum = Number(draftVal);
                      const validDraft = Number.isFinite(draftNum) && draftNum > 0 && draftNum <= 99999999 && (startNum <= 0 || draftNum > startNum);
                      const previewDist = validDraft && startNum > 0 ? draftNum - startNum : 0;
                      return (
                        <Panel title="Input KM Akhir (Tiba di Gudang)">
                          <div className="cv75-flat-card space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div className="text-sm font-bold text-slate-900">{target.area}</div>
                                <div className="text-xs text-slate-500">{shortDate(target.date)} · {target.fleetLabel}</div>
                              </div>
                              <span className="cv75-badge cv75-badge--amber">Perlu KM Akhir</span>
                            </div>
                            <div className="text-xs text-slate-600">
                              KM Awal tercatat: <strong className="font-mono text-slate-900">{startNum > 0 ? `${startNum.toLocaleString('id-ID')} km` : '-'}</strong>
                            </div>
                            <form className="cv66-km-form" onSubmit={e => saveEndKm(target, e)}>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={startNum > 0 ? startNum + 1 : 1}
                                max="99999999"
                                step="1"
                                value={draftVal}
                                placeholder="Masukkan KM Akhir"
                                aria-label="KM akhir kendaraan tiba di gudang"
                                onChange={e => setEndKmByTrip(prev => ({ ...prev, [target.id]: e.target.value }))}
                                required
                              />
                              <Button type="submit" disabled={busy || !validDraft} loading={busy}>Simpan</Button>
                            </form>
                            {draftVal !== '' && startNum > 0 && Number(draftVal) <= startNum && (
                              <p className="text-xs font-semibold text-rose-600">KM akhir harus lebih besar dari KM awal ({startNum.toLocaleString('id-ID')} km).</p>
                            )}
                            {previewDist > 0 && (
                              <div className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                                Estimasi jarak tempuh: {previewDist.toLocaleString('id-ID')} km
                              </div>
                            )}
                          </div>
                        </Panel>
                      );
                    })()}
                    <Empty icon={ClipboardCheck} title="Belum ada tugas" action={{label:'Lihat Kiriman',run:()=>nav('kiriman')}}/>
                  </>
                ) : <>
                  {tripPicker}<ActiveTrip trip={activeTrip} slot={activeSlot}/>
                  <Panel title="Persiapan">
                    {activeSlot === 'driver' ? <>
                      <div className="cv66-km"><div className="cv66-km-label"><IconTile icon={activeTrip.odometerStart ? CheckCircle2 : Truck} art={activeTrip.odometerStart ? 'success' : 'gauge'} tone={activeTrip.odometerStart ? 'green' : 'blue'}/><span className="cv66-row-title">KM Awal</span>{activeTrip.odometerStart && <span className="cv66-km-value">{activeTrip.odometerStart} km</span>}</div>
                        {!activeTrip.odometerStart && <form className="cv66-km-form" onSubmit={saveKm}><input type="number" inputMode="numeric" min="1" max="99999999" step="1" value={kmValue} placeholder="Isi KM" aria-label="KM awal kendaraan" onChange={e=>setKmValue(e.target.value)} required/><Button type="submit" disabled={busy || !Number.isFinite(Number(kmValue)) || Number(kmValue)<=0 || Number(kmValue)>99999999}>Simpan</Button></form>}
                      </div>
                      <div className="cv66-km">
                        <div className="cv66-km-label">
                          <IconTile icon={activeTrip.odometerEnd ? CheckCircle2 : Truck} art={activeTrip.odometerEnd ? 'success' : 'gauge'} tone={activeTrip.odometerEnd ? 'green' : 'blue'}/>
                          <div className="cv66-row-text">
                            <span className="cv66-row-title">KM Akhir (Pulang)</span>
                            <span className="cv66-meta">
                              {activeTrip.odometerEnd
                                ? `${Number(activeTrip.odometerEnd).toLocaleString('id-ID')} km`
                                : activeTrip.phase === 'going'
                                  ? 'Terbuka otomatis setelah klik Tiba di Gudang'
                                  : 'Diisi setelah armada tiba kembali di gudang'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <TaskRow
                        icon={ShieldCheck}
                        label="Cek Armada"
                        detail={!activeTrip.odometerStart ? 'Isi KM awal terlebih dahulu' : activeTrip.inspectionDone ? '7 kondisi & 4 foto bukti tersimpan' : '7 pemeriksaan kondisi · 4 foto bukti wajib'}
                        done={Boolean(activeTrip.inspectionDone)}
                        disabled={busy || !activeTrip.odometerStart}
                        onClick={()=>openTaskConfirm('inspection')}
                      />
                    </> : (
                      <TaskRow
                        icon={ClipboardCheck}
                        label="Form Keluar & Surat Jalan"
                        detail={
                          activeTrip.waybillValidated
                            ? '4 tanda tangan & surat jalan tervalidasi'
                            : 'Ringkasan kru, cek dokumen & 4 TTD wajib'
                        }
                        done={Boolean(activeTrip.waybillValidated)}
                        disabled={busy}
                        onClick={() => openTaskConfirm('waybill')}
                      />
                    )}
                  </Panel>
                  <Journey trip={activeTrip} busy={busy} onMove={handleMove}/>
                  {renderSolutionAlertsPanel(
                    activeTripSolutionAlerts.map(report => ({ trip: activeTrip, report })),
                    'Notifikasi Solusi Kendala dari SPV'
                  )}
                  <Panel title="Aktivitas" className="cv69-action-panel">
                    <ActionGrid
                      actions={WORK_FOR_SLOT[activeSlot]}
                      busy={busy}
                      badges={activeUnreadSolutionCount > 0 ? { kendala: activeUnreadSolutionCount } : undefined}
                      onAction={openReport}
                    />
                  </Panel>
                </>}
              </>}
              {screen === 'laporan' && <>
                {!reportKind && <Heading title="Laporan"/>}
                {!activeTrip || !activeSlot ? <Empty icon={FileText} title="Belum ada kiriman aktif" action={{label:'Lihat Kiriman',run:()=>nav('kiriman')}}/>
                  : reportKind ? !reportTrip ? <Empty icon={FileText} title="Kiriman tidak lagi aktif" action={{label:'Kembali',run:resetReport}}/> : <Panel><BackButton onClick={()=>{if(!busy){resetReport();clearNotice();}}}/><h2 className="cv66-section-title cv66-report-title">{reportKind === 'form_kirim' ? 'Form Kirim & Tagihan' : WORK_LABELS[reportKind]}</h2><p className="cv66-meta">{reportTrip.area} · {reportTrip.fleetLabel}</p>
                    {compressingPhoto && (
                      <div className="mb-3 flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700" role="status">
                        <LoaderCircle size={14} className="cv66-spin shrink-0" />
                        <span>Mengompresi foto agar unggahan cepat...</span>
                      </div>
                    )}
                    {!compressingPhoto && photoCompressionInfo && (
                      <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 size={14} className="shrink-0" />
                        <span>{photoCompressionInfo}</span>
                      </div>
                    )}
                    {reportKind === 'form_kirim' ? (
                      <CrewFormKirimManifest
                        user={user}
                        trip={reportTrip}
                        busy={busy}
                        onSuccess={msg => {
                          setFault('');
                          setMessage(msg);
                        }}
                        onError={err => setFault(err)}
                      />
                    ) : reportKind === 'bbm' ? (
                      <form className="cv66-form" onSubmit={sendReport}>
                        <div className="cv66-field">
                          <span>Lokasi SPBU</span>
                          <div className="cv75-option-grid cv75-option-grid--3">
                            {FUEL_STATION_CHOICES.map((choice: FuelStationChoice) => {
                              const active = fuelLocation === choice;
                              const urgent = choice === 'SPBU Lain (Urgent)';
                              return (
                                <button
                                  key={choice}
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setFuelLocation(choice)}
                                  className={`cv75-option-btn ${
                                    active ? (urgent ? 'cv75-option-btn--urgent' : 'cv75-option-btn--active') : ''
                                  }`}
                                >
                                  <span className="cv75-option-title">{choice}</span>
                                  <span className="cv75-option-sub">
                                    {urgent ? 'Butuh alasan urgent' : 'SPBU Rekanan AKK'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {fuelLocation === 'SPBU Lain (Urgent)' && (
                          <label className="cv66-field">
                            <span>Alasan SPBU Lain (Urgent) *</span>
                            <input
                              type="text"
                              className="cv75-input"
                              value={fuelUrgentReason}
                              onChange={e => setFuelUrgentReason(e.target.value)}
                              placeholder="Misal: Antrian Farly penuh / solar darurat di jalur"
                              maxLength={300}
                              required
                              disabled={busy}
                            />
                          </label>
                        )}

                        <label className="cv66-field">
                          <span>Keterangan Pengisian BBM (Nominal / Liter / KM)</span>
                          <textarea
                            value={reportNote}
                            onChange={e => setReportNote(e.target.value)}
                            maxLength={1200}
                            rows={3}
                            placeholder="Contoh: Isi Solar Rp 250.000 · KM 128.450"
                            disabled={busy}
                          />
                        </label>

                        <div className="cv66-field">
                          <div className="flex items-center justify-between gap-2">
                            <span>Foto Bukti Struk / Pompa ({bbmPhotos.length}/6)</span>
                            <span className="cv75-badge cv75-badge--blue">Min 1 Foto</span>
                          </div>
                          {bbmPhotos.length > 0 && (
                            <div className="cv75-photo-grid">
                              {bbmPhotos.map((ev, idx) => (
                                <div key={`bbm-ph-${idx}`} className="cv75-photo-thumb">
                                  <img src={ev.photo} alt={`Foto BBM ${idx + 1}`} />
                                  <button
                                    type="button"
                                    className="cv75-photo-del"
                                    aria-label={`Hapus foto BBM ${idx + 1}`}
                                    disabled={busy}
                                    onClick={() => setBbmPhotos(prev => prev.filter((_, i) => i !== idx))}
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                          {bbmPhotos.length < 6 && (
                            <div className="cv75-upload-row">
                              <button
                                type="button"
                                className="cv75-upload-btn"
                                disabled={busy}
                                onClick={() => startCamera('bbm')}
                              >
                                <Camera size={16} />
                                <span>Buka Kamera</span>
                              </button>
                              <label className="cv75-upload-btn" style={{ cursor: busy ? 'default' : 'pointer' }}>
                                <ImagePlus size={16} />
                                <span>Unggah Foto</span>
                                <input
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  disabled={busy}
                                  style={{ display: 'none' }}
                                  onChange={e => void handleFileUpload(e, 'bbm')}
                                />
                              </label>
                            </div>
                          )}
                        </div>

                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 min-w-0">
                              <MapPin
                                size={15}
                                className={
                                  accurateGps.status === 'locked'
                                    ? 'text-emerald-600 shrink-0'
                                    : accurateGps.status === 'error'
                                    ? 'text-rose-600 shrink-0'
                                    : 'text-blue-600 shrink-0'
                                }
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900">
                                  {accurateGps.status === 'locked' && accurateGps.reading
                                    ? `GPS Satelit Terkunci · Akurasi ±${accurateGps.reading.accuracyMeters} m`
                                    : accurateGps.status === 'error'
                                    ? 'GPS Satelit Belum Terkunci'
                                    : 'Mengunci Koordinat GPS Satelit...'}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono truncate">
                                  {accurateGps.reading
                                    ? `${accurateGps.reading.latitude.toFixed(6)}, ${accurateGps.reading.longitude.toFixed(6)}`
                                    : bbmExifGps
                                    ? `EXIF Foto: ${bbmExifGps.latitude.toFixed(6)}, ${bbmExifGps.longitude.toFixed(6)}`
                                    : accurateGps.error || 'Meminta sinyal satelit presisi tinggi'}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void accurateGps.refreshGps()}
                              disabled={busy}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-600 hover:bg-slate-100 cursor-pointer shrink-0"
                            >
                              <RefreshCw size={12} />
                              <span>Kunci Ulang GPS</span>
                            </button>
                          </div>

                          {liveBbmSpbuPreview?.gpsStatus && fuelLocation !== 'SPBU Lain (Urgent)' && (
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200 text-[11px]">
                              <span className="text-slate-600 font-medium">
                                Validasi Titik SPBU {fuelLocation}:
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md border font-semibold ${
                                  liveBbmSpbuPreview.isWithinGeofence
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-amber-50 text-amber-700 border-amber-200'
                                }`}
                              >
                                {liveBbmSpbuPreview.gpsStatus}
                              </span>
                            </div>
                          )}
                        </div>

                        <Button
                          type="submit"
                          disabled={
                            busy ||
                            cameraOpen ||
                            bbmPhotos.length === 0 ||
                            (fuelLocation === 'SPBU Lain (Urgent)' && fuelUrgentReason.trim().length < 3)
                          }
                          loading={busy}
                        >
                          <Check size={18} />
                          <span>Simpan Laporan BBM</span>
                        </Button>
                      </form>
                    ) : reportKind === 'kendala' ? (
                      <form className="cv66-form" onSubmit={sendReport}>
                        <div className="cv66-field">
                          <span>Kategori Kendala</span>
                          <div className="cv75-option-grid">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setKendalaSubType('jalan_rute')}
                              className={`cv75-option-btn ${kendalaSubType === 'jalan_rute' ? 'cv75-option-btn--active' : ''}`}
                            >
                              <span className="cv75-option-title">Kendala di Jalan &amp; Rute</span>
                              <span className="cv75-option-sub">Macet, akses jalan, teknis</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setKendalaSubType('antri_customer')}
                              className={`cv75-option-btn ${kendalaSubType === 'antri_customer' ? 'cv75-option-btn--urgent' : ''}`}
                            >
                              <span className="cv75-option-title">Antri Bongkar Customer</span>
                              <span className="cv75-option-sub">Antrean lama di gudang toko</span>
                            </button>
                          </div>
                        </div>

                        {kendalaSubType === 'antri_customer' && (
                          <div className="cv66-field">
                            <span>Nama Toko / Customer (Opsional)</span>
                            <input
                              type="text"
                              className="cv75-input"
                              value={outletName}
                              onChange={e => setOutletName(e.target.value)}
                              placeholder="Nama toko tempat antri bongkar"
                              disabled={busy}
                            />
                            {tripManifestSuggestions.customers.length > 0 && (
                              <div className="cv75-chip-wrap">
                                {tripManifestSuggestions.customers.slice(0, 6).map(cust => (
                                  <button
                                    key={cust}
                                    type="button"
                                    className={`cv75-chip ${outletName === cust ? 'cv75-chip--active' : ''}`}
                                    onClick={() => setOutletName(cust)}
                                  >
                                    {cust}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <label className="cv66-field">
                          <span>Keterangan Kendala *</span>
                          <textarea
                            value={reportNote}
                            onChange={e => setReportNote(e.target.value)}
                            minLength={3}
                            maxLength={1200}
                            required
                            rows={4}
                            placeholder="Jelaskan kendala di jalan atau antrean customer"
                            disabled={busy}
                          />
                        </label>

                        {reportEvidence ? (
                          <EvidencePreview evidence={reportEvidence} disabled={busy} onRetake={() => startCamera('default')} />
                        ) : (
                          <div className="cv75-upload-row">
                            <button type="button" className="cv75-upload-btn" disabled={busy} onClick={() => startCamera('default')}>
                              <Camera size={16} />
                              <span>Buka Kamera</span>
                            </button>
                            <label className="cv75-upload-btn" style={{ cursor: busy ? 'default' : 'pointer' }}>
                              <ImagePlus size={16} />
                              <span>Unggah Foto</span>
                              <input
                                type="file"
                                accept="image/*"
                                disabled={busy}
                                style={{ display: 'none' }}
                                onChange={e => void handleFileUpload(e, 'default')}
                              />
                            </label>
                          </div>
                        )}

                        <Button type="submit" disabled={busy || cameraOpen || !reportEvidence || reportNote.trim().length < 3} loading={busy}>
                          <Check size={18} />
                          <span>Simpan Laporan Kendala</span>
                        </Button>
                      </form>
                    ) : reportKind === 'toko' ? (
                      <form className="cv66-form" onSubmit={sendReport}>
                        <div className="cv66-field">
                          <span>Nama Pelanggan / Toko *</span>
                          <input
                            type="text"
                            className="cv75-input"
                            value={outletName}
                            onChange={e => setOutletName(e.target.value)}
                            placeholder="Contoh: TK GRAHA FROZEN / BU FERA"
                            required
                            disabled={busy}
                          />
                          {tripManifestSuggestions.customers.length > 0 && (
                            <div className="cv75-chip-wrap">
                              {tripManifestSuggestions.customers.slice(0, 8).map(cust => (
                                <button
                                  key={cust}
                                  type="button"
                                  className={`cv75-chip ${outletName === cust ? 'cv75-chip--active' : ''}`}
                                  onClick={() => setOutletName(cust)}
                                >
                                  <Store size={12} />
                                  <span>{cust}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <label className="cv66-field">
                          <span>Keterangan Kunjungan Toko *</span>
                          <textarea
                            value={reportNote}
                            onChange={e => setReportNote(e.target.value)}
                            minLength={3}
                            maxLength={1200}
                            required
                            rows={3}
                            placeholder="Contoh: Tiba di toko, sedang serah terima barang kiriman"
                            disabled={busy}
                          />
                        </label>

                        {reportEvidence ? (
                          <EvidencePreview evidence={reportEvidence} disabled={busy} onRetake={() => startCamera('default')} />
                        ) : (
                          <div className="cv75-upload-row">
                            <button type="button" className="cv75-upload-btn" disabled={busy} onClick={() => startCamera('default')}>
                              <Camera size={16} />
                              <span>Foto di Toko</span>
                            </button>
                            <label className="cv75-upload-btn" style={{ cursor: busy ? 'default' : 'pointer' }}>
                              <ImagePlus size={16} />
                              <span>Unggah Foto</span>
                              <input
                                type="file"
                                accept="image/*"
                                disabled={busy}
                                style={{ display: 'none' }}
                                onChange={e => void handleFileUpload(e, 'default')}
                              />
                            </label>
                          </div>
                        )}

                        <Button
                          type="submit"
                          disabled={busy || cameraOpen || !reportEvidence || outletName.trim().length < 2 || reportNote.trim().length < 3}
                          loading={busy}
                        >
                          <Check size={18} />
                          <span>Simpan Absen Toko</span>
                        </Button>
                      </form>
                    ) : (
                      /* Retur Barang: Pelanggan, No Faktur, Nama Item, Qty, Foto Faktur & Foto Barang */
                      <form className="cv66-form" onSubmit={sendReport}>
                        <div className="cv66-field">
                          <span>Nama Pelanggan / Toko *</span>
                          <input
                            type="text"
                            className="cv75-input"
                            value={outletName}
                            onChange={e => setOutletName(e.target.value)}
                            placeholder="Nama pelanggan yang melakukan retur"
                            required
                            disabled={busy}
                          />
                          {tripManifestSuggestions.customers.length > 0 && (
                            <div className="cv75-chip-wrap">
                              {tripManifestSuggestions.customers.slice(0, 6).map(cust => (
                                <button
                                  key={cust}
                                  type="button"
                                  className={`cv75-chip ${outletName === cust ? 'cv75-chip--active' : ''}`}
                                  onClick={() => {
                                    setOutletName(cust);
                                    const matchInv = tripManifestSuggestions.invoices.find(
                                      inv => inv.namaPelanggan.trim().toLowerCase() === cust.trim().toLowerCase()
                                    );
                                    if (matchInv?.noFaktur) setReturInvoice(matchInv.noFaktur);
                                  }}
                                >
                                  {cust}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="cv75-option-grid">
                          <label className="cv66-field">
                            <span>No. Faktur</span>
                            <input
                              type="text"
                              className="cv75-input"
                              list="retur-invoice-options"
                              value={returInvoice}
                              onChange={e => setReturInvoice(e.target.value)}
                              placeholder="FJ02-xxxx"
                              disabled={busy}
                            />
                            <datalist id="retur-invoice-options">
                              {tripManifestSuggestions.invoices.map(inv => (
                                <option key={inv.id} value={inv.noFaktur}>
                                  {inv.namaPelanggan}
                                </option>
                              ))}
                            </datalist>
                          </label>
                          <label className="cv66-field">
                            <span>Qty / Jumlah</span>
                            <input
                              type="text"
                              className="cv75-input"
                              value={returQty}
                              onChange={e => setReturQty(e.target.value)}
                              placeholder="Misal: 2 Dus / 5 Pak"
                              disabled={busy}
                            />
                          </label>
                        </div>

                        <label className="cv66-field">
                          <span>Nama Item Barang Retur *</span>
                          <input
                            type="text"
                            className="cv75-input"
                            value={returItemName}
                            onChange={e => setReturItemName(e.target.value)}
                            placeholder="Contoh: Cup 16oz Star / Mika Brownies M"
                            required
                            disabled={busy}
                          />
                        </label>

                        <label className="cv66-field">
                          <span>Keterangan Alasan Retur *</span>
                          <textarea
                            value={reportNote}
                            onChange={e => setReportNote(e.target.value)}
                            minLength={3}
                            maxLength={1200}
                            required
                            rows={3}
                            placeholder="Misal: Kemasan penyok / salah kirim ukuran oleh toko"
                            disabled={busy}
                          />
                        </label>

                        <div className="cv75-dual-upload">
                          {/* Slot 1: Foto Faktur */}
                          <div className="cv75-flat-card space-y-2">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold text-slate-800">1. Foto Faktur *</span>
                              <span className={`cv75-badge ${returFakturEvidence ? 'cv75-badge--green' : 'cv75-badge--amber'}`}>
                                {returFakturEvidence ? 'OK' : 'Wajib'}
                              </span>
                            </div>
                            {returFakturEvidence ? (
                              <div className="cv75-photo-thumb">
                                <img src={returFakturEvidence.photo} alt="Foto Faktur Retur" />
                                <button
                                  type="button"
                                  className="cv75-photo-del"
                                  onClick={() => setReturFakturEvidence(null)}
                                  aria-label="Hapus foto faktur"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <button type="button" className="cv75-upload-btn" disabled={busy} onClick={() => startCamera('retur_faktur')}>
                                  <Camera size={15} />
                                  <span>Kamera Faktur</span>
                                </button>
                                <label className="cv75-upload-btn" style={{ cursor: busy ? 'default' : 'pointer' }}>
                                  <ImagePlus size={15} />
                                  <span>Unggah Faktur</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    disabled={busy}
                                    style={{ display: 'none' }}
                                    onChange={e => void handleFileUpload(e, 'retur_faktur')}
                                  />
                                </label>
                              </div>
                            )}
                          </div>

                          {/* Slot 2: Foto Barang */}
                          <div className="cv75-flat-card space-y-2">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold text-slate-800">2. Foto Barang *</span>
                              <span className={`cv75-badge ${returBarangEvidence ? 'cv75-badge--green' : 'cv75-badge--amber'}`}>
                                {returBarangEvidence ? 'OK' : 'Wajib'}
                              </span>
                            </div>
                            {returBarangEvidence ? (
                              <div className="cv75-photo-thumb">
                                <img src={returBarangEvidence.photo} alt="Foto Barang Retur" />
                                <button
                                  type="button"
                                  className="cv75-photo-del"
                                  onClick={() => setReturBarangEvidence(null)}
                                  aria-label="Hapus foto barang"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <button type="button" className="cv75-upload-btn" disabled={busy} onClick={() => startCamera('retur_barang')}>
                                  <Camera size={15} />
                                  <span>Kamera Barang</span>
                                </button>
                                <label className="cv75-upload-btn" style={{ cursor: busy ? 'default' : 'pointer' }}>
                                  <ImagePlus size={15} />
                                  <span>Unggah Barang</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    disabled={busy}
                                    style={{ display: 'none' }}
                                    onChange={e => void handleFileUpload(e, 'retur_barang')}
                                  />
                                </label>
                              </div>
                            )}
                          </div>
                        </div>

                        <Button
                          type="submit"
                          disabled={
                            busy ||
                            cameraOpen ||
                            !returFakturEvidence ||
                            !returBarangEvidence ||
                            outletName.trim().length < 2 ||
                            returItemName.trim().length < 2 ||
                            reportNote.trim().length < 3
                          }
                          loading={busy}
                        >
                          <Check size={18} />
                          <span>Simpan Retur Barang</span>
                        </Button>
                      </form>
                    )}</Panel> : <>{tripPicker}{renderSolutionAlertsPanel(activeTripSolutionAlerts.map(report => ({ trip: activeTrip, report })), 'Notifikasi & Riwayat Solusi Kendala SPV')}<Panel title={activeTrip.area} className="cv66-report-list cv69-action-panel"><ActionGrid actions={WORK_FOR_SLOT[activeSlot]} busy={busy} badges={activeUnreadSolutionCount > 0 ? { kendala: activeUnreadSolutionCount } : undefined} onAction={openReport}/></Panel></>}
              </>}
              {screen === 'riwayat' && <>
                <Heading title="Riwayat"/>
                {pendingEndKmTrips.length > 0 && (() => {
                  const target = pendingEndKmTrips[0];
                  const startNum = Number(target.odometerStart || 0);
                  const draftVal = endKmByTrip[target.id] || '';
                  const draftNum = Number(draftVal);
                  const validDraft = Number.isFinite(draftNum) && draftNum > 0 && draftNum <= 99999999 && (startNum <= 0 || draftNum > startNum);
                  const previewDist = validDraft && startNum > 0 ? draftNum - startNum : 0;
                  return (
                    <Panel title="Input KM Akhir (Tiba di Gudang)">
                      <div className="cv75-flat-card space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-bold text-slate-900">{target.area}</div>
                            <div className="text-xs text-slate-500">{shortDate(target.date)} · {target.fleetLabel}</div>
                          </div>
                          <span className="cv75-badge cv75-badge--amber">Wajib KM Akhir</span>
                        </div>
                        <div className="text-xs text-slate-600">
                          KM Awal tercatat: <strong className="font-mono text-slate-900">{startNum > 0 ? `${startNum.toLocaleString('id-ID')} km` : '-'}</strong>
                        </div>
                        <form className="cv66-km-form" onSubmit={e => saveEndKm(target, e)}>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={startNum > 0 ? startNum + 1 : 1}
                            max="99999999"
                            step="1"
                            value={draftVal}
                            placeholder="Isi KM Akhir setelah tiba"
                            aria-label="KM akhir kendaraan"
                            onChange={e => setEndKmByTrip(prev => ({ ...prev, [target.id]: e.target.value }))}
                            required
                          />
                          <Button type="submit" disabled={busy || !validDraft} loading={busy}>Simpan KM Akhir</Button>
                        </form>
                        {draftVal !== '' && startNum > 0 && Number(draftVal) <= startNum && (
                          <p className="text-xs font-semibold text-rose-600">KM akhir harus lebih besar dari KM awal ({startNum.toLocaleString('id-ID')} km).</p>
                        )}
                        {previewDist > 0 && (
                          <div className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                            Jarak Tempuh: {previewDist.toLocaleString('id-ID')} km
                          </div>
                        )}
                      </div>
                    </Panel>
                  );
                })()}
                {completed.length ? completed.map(t=>{
                  const open=expandedHistory===t.id;
                  const slot=slotForUser(t,user);
                  const startNum = Number(t.odometerStart || 0);
                  const endNum = Number(t.odometerEnd || 0);
                  const tripDist = startNum > 0 && endNum > startNum ? endNum - startNum : 0;
                  const inlineDraftVal = endKmByTrip[t.id] || '';
                  const inlineDraftNum = Number(inlineDraftVal);
                  const validInlineDraft = Number.isFinite(inlineDraftNum) && inlineDraftNum > 0 && inlineDraftNum <= 99999999 && (startNum <= 0 || inlineDraftNum > startNum);
                  return (
                    <article className="cv66-panel cv66-history" key={t.id}>
                      <button type="button" className="cv66-row" aria-expanded={open} onClick={()=>setExpandedHistory(open?null:t.id)}>
                        <IconTile icon={CheckCircle2} tone="green"/>
                        <span className="cv66-row-text">
                          <span className="cv66-history-title">{t.area}</span>
                          <span className="cv66-meta">
                            {shortDate(t.date)} · {t.fleetLabel}{slot ? ` · ${roleName(slot)}` : ''}
                            {tripDist > 0 ? ` · ${tripDist.toLocaleString('id-ID')} km` : slot === 'driver' && !t.odometerEnd ? ' · Menunggu KM Akhir' : ''}
                          </span>
                        </span>
                        <ChevronDown size={20} className={`cv66-chevron ${open?'cv66-rotated':''}`}/>
                      </button>
                      {open && (
                        <div className="space-y-3">
                          <dl className="cv66-history-detail">
                            <div><dt>Berangkat</dt><dd>{t.departedAt?new Date(t.departedAt).toLocaleString('id-ID'):'-'}</dd></div>
                            <div><dt>Tiba di Gudang</dt><dd>{t.returnedAt?new Date(t.returnedAt).toLocaleString('id-ID'):'-'}</dd></div>
                            <div><dt>KM Awal</dt><dd>{startNum > 0 ? `${startNum.toLocaleString('id-ID')} km` : '-'}</dd></div>
                            <div><dt>KM Akhir</dt><dd>{endNum > 0 ? `${endNum.toLocaleString('id-ID')} km` : 'Belum diisi'}</dd></div>
                            <div><dt>Jarak Tempuh</dt><dd>{tripDist > 0 ? `${tripDist.toLocaleString('id-ID')} km` : '-'}</dd></div>
                            <div><dt>Laporan</dt><dd>{t.reports.length}</dd></div>
                          </dl>
                          {slot === 'driver' && !t.odometerEnd && t.id !== pendingEndKmTrips[0]?.id && (
                            <form className="cv66-km-form" onSubmit={e => saveEndKm(t, e)}>
                              <input
                                type="number"
                                inputMode="numeric"
                                min={startNum > 0 ? startNum + 1 : 1}
                                max="99999999"
                                step="1"
                                value={inlineDraftVal}
                                placeholder="Isi KM Akhir"
                                aria-label="KM akhir kendaraan"
                                onChange={e => setEndKmByTrip(prev => ({ ...prev, [t.id]: e.target.value }))}
                                required
                              />
                              <Button type="submit" disabled={busy || !validInlineDraft} loading={busy}>Simpan</Button>
                            </form>
                          )}
                        </div>
                      )}
                    </article>
                  );
                }) : <Empty icon={FileClock} title="Belum ada riwayat"/>}
              </>}
            </motion.div>
          </AnimatePresence>}
        </main>
        <nav className="cv66-tabs" aria-label="Navigasi pekerjaan">{TABS.map(({id,label})=><motion.button type="button" key={id} aria-current={screen===id?'page':undefined} className={`cv66-tab ${screen===id?'cv66-tab--active':''}`} onClick={()=>nav(id)} whileTap={reduced ? undefined : {scale:.94}}>{screen===id && <motion.span className="cv69-tab-indicator" layoutId="cv69-tab-indicator" transition={reduced?{duration:0}:{type:'spring',stiffness:440,damping:36}}/>}{id==='laporan' && unreadSolutionCount>0 && <span className="cv76-tab-badge" aria-label={`${unreadSolutionCount} solusi kendala belum dibaca`}>{unreadSolutionCount}</span>}<CrewArt name={TAB_ART[id]} size={30} active={screen===id}/><span className="cv69-tab-label">{label}</span></motion.button>)}</nav>
      </div>
      <AnimatePresence>
        {claimId && <Dialog key="claim" title={claimPosition ? "Konfirmasi Kiriman" : "Pilih Posisi"} busy={busy} onClose={closeClaim}>
          {notice}
          {claimTarget && <div className="cv66-dialog-trip"><span className="cv66-dialog-area">{claimTarget.area}</span><span className="cv66-meta">{shortDate(claimTarget.date)} · {claimTarget.fleetLabel} · {claimTarget.departureTime} WIB</span></div>}
          {!claimPosition ? <div className="cv66-choice-grid">{(['driver','helper'] as const).map(slot=>{const occupied=Boolean(claimTarget?.[slot]);return <button type="button" className="cv66-choice" key={slot} disabled={busy || occupied || !claimTarget || claimTarget.phase!=='waiting' || !claimAllowed || Boolean(claimTarget && slotForUser(claimTarget,user))} onClick={()=>{clearNotice();setClaimPosition(slot);}}><IconTile icon={slot==='driver'?Truck:Users} size={60}/><span className="cv66-choice-title">{roleName(slot)}</span>{occupied && <span className="cv66-meta">Sudah terisi</span>}</button>})}</div> : <>
            <div className="cv66-row"><IconTile icon={claimPosition==='driver'?Truck:Users} size={48}/><span className="cv66-row-text"><span className="cv66-meta">Posisi</span><span className="cv66-row-title">{roleName(claimPosition)}</span></span></div>
            <p className="cv66-required">Kiriman lain terkunci sampai kiriman ini selesai.</p>
            {!claimPositionAvailable && <p className="cv66-required" role="alert">Posisi sudah tidak tersedia. Pilih kembali atau muat ulang.</p>}
            <Button onClick={submitClaim} disabled={busy || !claimPositionAvailable} loading={busy}><Check size={18}/>Ya, Ambil Kiriman</Button>
            <Button variant="secondary" disabled={busy} onClick={()=>{clearNotice();setClaimPosition(null);}}>Ganti Posisi</Button>
            <button type="button" className="cv66-back" disabled={busy} onClick={closeClaim}>Batal</button>
          </>}
          {!claimEnabled && <p className="cv66-required">Pengambilan kiriman belum aktif.</p>}
        </Dialog>}
        {taskConfirm?.kind === 'inspection' && (
          <Dialog
            key="check"
            title="Cek Armada"
            busy={busy}
            onClose={() => { setTaskConfirm(null); setInspectionCameraKey(null); clearNotice(); }}
          >
            {notice}
            <div className={`cv72-check-summary ${!inspectionValidationError ? 'cv72-check-summary--ready' : ''}`}>
              <span>Terisi: {inspectionAnsweredCount}/{VEHICLE_CHECKLIST_ITEMS.length}</span>
              <span>Foto bukti: {inspectionPhotoCount}/{inspectionPhotoTotal}</span>
            </div>
            <div className="cv72-check-list">
              {VEHICLE_CHECKLIST_ITEMS.map(item => {
                const selectedStatus = inspectionStatuses[item.key] || '';
                const evidence = item.requiresPhoto ? inspectionPhotos[item.key] : undefined;
                const itemComplete = Boolean(selectedStatus) && (!item.requiresPhoto || Boolean(evidence?.photo));
                return (
                  <div key={item.key} className={`cv72-check-card ${itemComplete ? 'cv72-check-card--done' : ''}`}>
                    <div className="cv72-check-top" style={{ cursor: 'default' }}>
                      <span className="cv72-check-label">{item.label}</span>
                      {item.requiresPhoto && (
                        <span className={`cv72-photo-badge ${evidence?.photo ? 'cv72-photo-badge--ok' : ''}`}>
                          <Camera size={12}/>
                          {evidence?.photo ? 'Foto OK' : 'Wajib Foto'}
                        </span>
                      )}
                    </div>
                    <div className="cv72-choice-row" role="radiogroup" aria-label={item.label}>
                      {item.options.map((opt, idx) => {
                        const active = selectedStatus === opt;
                        const activeClass = active ? (idx === 0 ? 'cv72-choice-btn--ok' : 'cv72-choice-btn--warn') : '';
                        return (
                          <button
                            key={opt}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            disabled={busy}
                            className={`cv72-choice-btn ${activeClass}`}
                            onClick={() => setInspectionStatuses(prev => ({ ...prev, [item.key]: opt }))}
                          >
                            {active && <Check size={14}/>}
                            <span>{opt}</span>
                          </button>
                        );
                      })}
                    </div>
                    {item.requiresPhoto && (
                      <div className="cv72-check-photo-row">
                        {evidence?.photo && (
                          <img src={evidence.photo} alt={`Bukti ${item.label}`} className="cv72-check-thumb"/>
                        )}
                        <div className="cv72-check-photo-actions">
                          <button
                            type="button"
                            className={`cv72-photo-btn ${evidence?.photo ? 'cv72-photo-btn--ghost' : ''}`}
                            disabled={busy}
                            onClick={() => { clearNotice(); setInspectionCameraKey(item.key); }}
                          >
                            {evidence?.photo ? <RotateCcw size={14}/> : <Camera size={14}/>}
                            <span>{evidence?.photo ? 'Ambil Ulang' : 'Ambil Foto'}</span>
                          </button>
                          {evidence?.photo && (
                            <span className="cv66-meta">Dokumentasi tersimpan</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {inspectionValidationError && (
              <p className="cv72-check-warning" role="alert">{inspectionValidationError}</p>
            )}
            <Button
              disabled={busy || Boolean(inspectionCameraKey) || Boolean(inspectionValidationError)}
              loading={busy}
              onClick={() => saveCheck()}
            >
              <Check size={18}/>Simpan Cek Armada
            </Button>
            {!qa && <p className="cv66-meta cv66-gps">Seluruh 7 pilihan & 4 foto bukti wajib lengkap sebelum melanjutkan ke Berangkat.</p>}
          </Dialog>
        )}
        {taskConfirm?.kind === 'waybill' && activeTrip && (
          <DepartureFormModal
            key="waybill-departure"
            trip={ongoing.find(t => t.id === taskConfirm.tripId) || activeTrip}
            actorName={user.fullName || 'Helper'}
            busy={busy}
            qa={qa}
            notice={notice}
            onClose={() => { setTaskConfirm(null); clearNotice(); }}
            onSubmit={departureData => saveCheck(departureData)}
          />
        )}
        {accountOpen && <Dialog key="account" title="Akun" onClose={()=>{setAccountOpen(false);clearNotice();}}><div className="cv66-profile"><span className="cv66-profile-avatar">{initials(user.fullName)}</span><div><span className="cv66-profile-name">{user.fullName||'Kru AKK'}</span><span className="cv66-meta">{user.email}</span></div></div>{!qa && onOpenClassic && <Button variant="secondary" onClick={()=>{setAccountOpen(false);onOpenClassic();}}>Fitur Operasional Lengkap<ArrowUpRight size={18}/></Button>}<Button variant="danger" onClick={()=>logisticsStore.logoutUser()}><LogOut size={18}/>Keluar Akun</Button></Dialog>}
        {photoModal && (
          <Dialog key="photo-modal" title={photoModal.title} onClose={() => setPhotoModal(null)}>
            {photoModal.loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-600">
                <LoaderCircle size={18} className="cv66-spin text-blue-600"/>
                <span>Memuat foto dari server...</span>
              </div>
            ) : photoModal.error ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-center text-xs font-medium text-rose-700">
                {photoModal.error}
              </div>
            ) : (
              <div className="space-y-3">
                {photoModal.urls.map((url, idx) => (
                  <img
                    key={`modal-photo-${idx}`}
                    src={url}
                    alt={`${photoModal.title} ${idx + 1}`}
                    className="w-full max-h-80 object-contain rounded-xl border border-slate-200 bg-slate-50"
                  />
                ))}
              </div>
            )}
            <Button variant="secondary" onClick={() => setPhotoModal(null)}>Tutup</Button>
          </Dialog>
        )}
      </AnimatePresence>
      {cameraOpen && reportTrip && reportKind && (
        <CrewLiveCamera
          key={`${reportTrip.id}:${reportKind}:${cameraTarget}`}
          preferredGps={reportKind === 'bbm' ? liveBbmGpsFix : null}
          title={
            cameraTarget === 'retur_faktur'
              ? 'Foto Faktur Retur'
              : cameraTarget === 'retur_barang'
              ? 'Foto Barang Retur'
              : cameraTarget === 'bbm'
              ? 'Foto Bukti Pengisian BBM'
              : undefined
          }
          onClose={() => setCameraOpen(false)}
          onCapture={evidence => {
            if (cameraTarget === 'bbm') {
              setBbmPhotos(prev => [...prev, evidence].slice(0, 6));
            } else if (cameraTarget === 'retur_faktur') {
              setReturFakturEvidence(evidence);
            } else if (cameraTarget === 'retur_barang') {
              setReturBarangEvidence(evidence);
            } else {
              setReportEvidence(evidence);
            }
            setCameraOpen(false);
            clearNotice();
          }}
        />
      )}
      {taskConfirm?.kind === 'inspection' && activeInspectionCamItem && (
        <CrewLiveCamera
          key={`insp-${taskConfirm.tripId}-${activeInspectionCamItem.key}`}
          title={`Foto: ${activeInspectionCamItem.label}`}
          onClose={() => setInspectionCameraKey(null)}
          onCapture={evidence => {
            const key = activeInspectionCamItem.key;
            setInspectionPhotos(prev => ({ ...prev, [key]: evidence }));
            setInspectionCameraKey(null);
            clearNotice();
          }}
        />
      )}
    </div>, document.body
  );
};
export default CrewFieldApp;
