import type { Express } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getDbPool, isDatabaseConfigured } from './db';
import { validateCameraEvidence } from '../src/components/crew/crewCaptureEvidence';
import { resolveServerFuelStationGps } from './officialFuelStations';
/* AKK_CREW_CAPTURE_V68 */

/**
 * V65 crew slot ownership API. This is deliberately separate from the generic
 * schedule-snapshot writer: SELECT ... FOR UPDATE makes two phones claiming the
 * same position serialize on the actual MySQL row, not on browser localStorage.
 * The actor is ALWAYS the authenticated session, never a userId from the body.
 */
interface CrewApiOptions {
  requireAuth: any;
  onSchedulesChanged: (payload: any) => void;
  saveReport: (report: any) => Promise<void>;
  getReports: () => Promise<any[]>;
  getSchedulesPayload?: () => Promise<any> | any;
  resolveFleetInfo?: (trip: any) => Promise<{
    fleetId?: string;
    plateNumber: string;
    vehicleType?: string;
    initialCode?: string;
    fuelLevelPercent?: number;
  }>;
  syncFleetChecklist?: (params: {
    trip: any;
    actor: any;
    checklist: any[];
    odometerKm: number;
    now: string;
  }) => Promise<void>;
  upsertDepartureShift?: (params: {
    trip: any;
    action: 'depart' | 'arrive';
    actor: any;
    now: string;
    gps: { latitude: number; longitude: number; accuracy: number };
  }) => Promise<void>;
}

type Position = 'driver' | 'helper';
const MAX_REPORT_EVENTS = 180;
const ALLOWED_CREW_ROLES = new Set(['driver', 'crew_helper']);
const isPreviewRuntime = Boolean(process.env.K_SERVICE) || process.env.NODE_ENV !== 'production';
const APP_STATE_PATH = path.join(process.cwd(), 'data', 'server_app_state.json');

let localMutationQueue: Promise<void> = Promise.resolve();
const runSerializedLocal = async <T>(fn: () => Promise<T> | T): Promise<T> => {
  const prev = localMutationQueue;
  let release!: () => void;
  localMutationQueue = new Promise<void>(resolve => { release = resolve; });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
};

const readLocalAppState = (key: string): any | null => {
  try {
    if (!fs.existsSync(APP_STATE_PATH)) return null;
    const raw = JSON.parse(fs.readFileSync(APP_STATE_PATH, 'utf8'));
    return key in raw ? raw[key] : null;
  } catch {
    return null;
  }
};

const writeLocalAppState = (key: string, value: any): void => {
  try {
    const dir = path.dirname(APP_STATE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    let data: Record<string, any> = {};
    if (fs.existsSync(APP_STATE_PATH)) {
      try { data = JSON.parse(fs.readFileSync(APP_STATE_PATH, 'utf8')); } catch {}
    }
    data[key] = value;
    data[`${key}_updated_at`] = new Date().toISOString();
    fs.writeFileSync(APP_STATE_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch {}
};

const jsonValue = (raw: unknown): any => {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(String(raw)); } catch { return null; }
};
const clean = (value: unknown) => String(value ?? '').trim();
const ident = (value: unknown) => clean(value).toLocaleLowerCase('id-ID').replace(/^(?:(?:crw|usr)-)+/, '');

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

function formatWibDateIso(value: unknown): string {
  if (!value) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : WIB_DATE_FORMATTER.format(value);
  }
  const raw = clean(value);
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:\+07:?00)?$/i.test(raw)) {
    return raw.slice(0, 10);
  }
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) {
    return WIB_DATE_FORMATTER.format(d);
  }
  const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : '';
}

function addDaysWib(dateIso: string, days: number): string {
  const cleanIso = formatWibDateIso(dateIso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanIso)) return cleanIso;
  const [y, m, d] = cleanIso.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return Number.isNaN(shifted.getTime()) ? cleanIso : WIB_DATE_FORMATTER.format(shifted);
}

export function getTodayAndTomorrowWib(): { todayWib: string; tomorrowWib: string } {
  const todayWib = WIB_DATE_FORMATTER.format(new Date());
  const tomorrowWib = addDaysWib(todayWib, 1);
  return { todayWib, tomorrowWib };
}

function tripDayKey(s: any): string {
  return (
    formatWibDateIso(s?.schedule_date) ||
    formatWibDateIso(s?.deliveryDate) ||
    formatWibDateIso(s?.tanggal_berangkat) ||
    formatWibDateIso(s?.departureDate) ||
    ''
  );
}

function scheduleBranch(schedule: any): string | null {
  const direct = clean(schedule?.originBranchId || schedule?.branchId || schedule?.cabangId || schedule?.cabang_id);
  if (direct === 'cab-sidoarjo' || direct === 'cab-banyuwangi') return direct;
  const origin = clean(schedule?.originName).toLowerCase();
  if (/sidoarjo|surabaya/.test(origin)) return 'cab-sidoarjo';
  if (/nusantara|banyuwangi|rogojampi/.test(origin)) return 'cab-banyuwangi';
  const fleetBranch = clean(schedule?.fleet?.branchId);
  if (fleetBranch === 'cab-sidoarjo' || fleetBranch === 'cab-banyuwangi') return fleetBranch;
  const storeCity = clean(schedule?.store?.city).toLowerCase();
  if (/sidoarjo|surabaya/.test(storeCity)) return 'cab-sidoarjo';
  return null; // Never silently assume Nusantara for unknown origin.
}

function branchAllowed(
  actor: any,
  branchId: string,
  write = false,
  branchStateUserPerms?: Record<string, any> | null
): boolean {
  if (!branchId) return false;
  if (actor?.role === 'super_admin') return true;
  const permissions = jsonValue(actor?.permissions_json ?? actor?.permissions) || {};
  const rawPerBranch = permissions.branchPermissions;
  const hasActorPerBranch = Boolean(rawPerBranch && typeof rawPerBranch === 'object' && Object.keys(rawPerBranch).length > 0);
  const hasStatePerBranch = Boolean(branchStateUserPerms && typeof branchStateUserPerms === 'object' && Object.keys(branchStateUserPerms).length > 0);
  const perBranch = hasActorPerBranch ? rawPerBranch : (hasStatePerBranch ? branchStateUserPerms : null);
  const isCrewRole = ALLOWED_CREW_ROLES.has(String(actor?.role || ''));
  const isLogisticsSupervisor = String(actor?.role || '').toLowerCase() === 'spv_logistik';

  if (perBranch) {
    const entry = perBranch[branchId];
    if (entry && typeof entry === 'object') {
      if (!entry.enabled) return false;
      if (entry.allAccess) return true;
      const logistics = entry.modules?.logistics ?? permissions.modules?.logistics;
      if (!logistics) return isCrewRole || isLogisticsSupervisor;
      if (!logistics.enabled) return false;
      const dp = logistics.subMenus?.driver_portal;
      const pd = logistics.subMenus?.portal_driver;
      const levels = [dp, pd];
      if (levels.includes('full_access') || (!write && levels.includes('read_only'))) return true;
      if (!write && isLogisticsSupervisor) {
        const supKeys = ['schedules', 'driver_reports', 'portal_validation', 'km_recap'];
        if (supKeys.some(k => ['full_access', 'read_only'].includes(String(logistics.subMenus?.[k] || '')))) {
          return true;
        }
      }
      if (isCrewRole && dp !== 'none' && pd !== 'none') return true;
      return false;
    }
    const anyOtherEnabled = Object.entries(perBranch).some(([k, v]: [string, any]) => k !== branchId && Boolean(v?.enabled));
    if (anyOtherEnabled) return false;
  }

  // Fallback untuk akun Driver/Helper yang baru disetujui atau belum pernah disimpan ulang per-cabang (selaras dengan default branchStore: cab-banyuwangi)
  if (branchId !== 'cab-banyuwangi') return false;
  const legacyLogistics = permissions.modules?.logistics;
  if (legacyLogistics && typeof legacyLogistics === 'object') {
    if (!legacyLogistics.enabled) return false;
    const dp = legacyLogistics.subMenus?.driver_portal;
    const pd = legacyLogistics.subMenus?.portal_driver;
    const levels = [dp, pd];
    if (levels.includes('full_access') || (!write && levels.includes('read_only'))) return true;
    if (isCrewRole && dp !== 'none' && pd !== 'none') return true;
    return false;
  }
  return isCrewRole && String(actor?.status || '').toLowerCase() === 'approved';
}

const isFilledSlotValue = (v: unknown) =>
  Boolean(clean(v) && !/^(?:-|none|pending|tbd|drv-pending|crew-driver-tbd)$/i.test(clean(v)));

function getPortalSlotMember(schedule: any, slot: Position): { id: string; name: string; crewObj?: any } | null {
  if (!schedule || typeof schedule !== 'object') return null;
  const portalId = slot === 'driver' ? schedule.portalCrewId : schedule.portalCrewHelperId;
  const portalCrew = slot === 'driver' ? schedule.portalCrew : schedule.portalCrewHelper;
  if (isFilledSlotValue(portalId) || isFilledSlotValue(portalCrew?.id)) {
    const id = clean(portalCrew?.id || portalId);
    const name = clean(portalCrew?.name);
    return { id, name, crewObj: portalCrew && typeof portalCrew === 'object' ? portalCrew : undefined };
  }
  const audit = Array.isArray(schedule.crewClaimAudit) ? schedule.crewClaimAudit : [];
  const claimed = [...audit].reverse().find((entry: any) => entry?.slot === slot && clean(entry?.actorId));
  if (!claimed) return null;
  const legacyId = slot === 'driver' ? schedule.crewId : schedule.crewHelperId;
  const legacyCrew = slot === 'driver' ? schedule.crew : schedule.crewHelper;
  if (isFilledSlotValue(legacyId) || isFilledSlotValue(legacyCrew?.id)) {
    const id = clean(legacyCrew?.id || legacyId);
    const name = clean(legacyCrew?.name || claimed.actorName);
    return { id, name, crewObj: legacyCrew && typeof legacyCrew === 'object' ? legacyCrew : undefined };
  }
  return {
    id: `crw-${clean(claimed.actorId)}`,
    name: clean(claimed.actorName) || 'Kru AKK'
  };
}

function getJakartaTodayTomorrow(): { today: string; tomorrow: string } {
  const { todayWib, tomorrowWib } = getTodayAndTomorrowWib();
  return { today: todayWib, tomorrow: tomorrowWib };
}

function stripScheduleBase64ForList(schedule: any): any {
  if (!schedule || typeof schedule !== 'object') return schedule;
  const {
    podPhotoUrl,
    photoUrl,
    photos,
    crewFieldEvents,
    crewInspectionChecklist,
    departureValidation,
    ...rest
  } = schedule;

  const lightChecklist = Array.isArray(crewInspectionChecklist)
    ? crewInspectionChecklist.map((item: any) => ({
        key: item?.key,
        label: item?.label,
        status: item?.status,
        checked: Boolean(item?.checked),
        requiresPhoto: Boolean(item?.requiresPhoto),
        photoAttached: Boolean(item?.photoAttached || item?.photo),
        capturedAt: item?.capturedAt
      }))
    : undefined;

  const lightDepartureValidation =
    departureValidation && typeof departureValidation === 'object'
      ? {
          summary: departureValidation.summary,
          checks: departureValidation.checks,
          signerNames: departureValidation.signerNames,
          signedAt: departureValidation.signedAt,
          signedBy: departureValidation.signedBy,
          hasSignatures: Boolean(
            departureValidation.signatures &&
              Object.keys(departureValidation.signatures).length > 0
          )
        }
      : undefined;

  const hasPhoto = Boolean(
    podPhotoUrl ||
      photoUrl ||
      (Array.isArray(photos) && photos.length > 0) ||
      (Array.isArray(crewInspectionChecklist) &&
        crewInspectionChecklist.some((x: any) => Boolean(x?.photo || x?.photoAttached))) ||
      lightDepartureValidation?.hasSignatures
  );

  return {
    ...rest,
    ...(lightChecklist ? { crewInspectionChecklist: lightChecklist } : {}),
    ...(lightDepartureValidation ? { departureValidation: lightDepartureValidation } : {}),
    hasPhoto
  };
}

function sanitizeScheduleForPortal(schedule: any): any {
  const portalDriver = getPortalSlotMember(schedule, 'driver');
  const portalHelper = getPortalSlotMember(schedule, 'helper');
  const stripped = stripScheduleBase64ForList(schedule);
  return {
    ...stripped,
    crewId: portalDriver ? portalDriver.id : '',
    crew: portalDriver
      ? portalDriver.crewObj || { id: portalDriver.id, name: portalDriver.name || 'Driver' }
      : undefined,
    crewHelperId: portalHelper ? portalHelper.id : undefined,
    crewHelper: portalHelper
      ? portalHelper.crewObj || { id: portalHelper.id, name: portalHelper.name || 'Helper' }
      : undefined,
    crewHelper2Id: undefined,
    crewHelper2: undefined,
    backupCrewId: undefined,
    backupCrewName: undefined,
    backupPosition: undefined,
    backupTargetName: undefined
  };
}

function toMysqlDateTimeStr(value: unknown): string | null {
  if (!value) return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function extractDeliveryScheduleFields(sch: any) {
  const branchId = scheduleBranch(sch) || 'cab-banyuwangi';
  const scheduleDate = tripDayKey(sch) || getJakartaTodayTomorrow().today;
  const portalDriver = getPortalSlotMember(sch, 'driver');
  const portalHelper = getPortalSlotMember(sch, 'helper');
  const fleetId = clean(sch?.fleetId || sch?.fleet?.id) || null;
  const fleetCode = clean(sch?.fleet?.initialCode || sch?.armada) || null;
  const plateNumber = clean(sch?.fleet?.plateNumber || sch?.armada) || null;
  const areaTujuan = clean(sch?.areaName || sch?.store?.storeName) || 'Area belum ditentukan';
  const departTime =
    clean(sch?.departureTime) ||
    clean(sch?.departureDate).match(/T(\d{2}:\d{2})/)?.[1] ||
    '07:30';
  const hasPhoto = Boolean(
    sch?.podPhotoUrl ||
      sch?.hasPhoto ||
      (Array.isArray(sch?.crewInspectionChecklist) &&
        sch.crewInspectionChecklist.some((x: any) => Boolean(x?.photo || x?.photoAttached))) ||
      (sch?.departureValidation?.signatures &&
        Object.keys(sch.departureValidation.signatures).length > 0) ||
      sch?.departureValidation?.hasSignatures
  )
    ? 1
    : 0;

  return {
    scheduleId: clean(sch?.id),
    poCode: clean(sch?.trackingNumber || sch?.id),
    cabangId: branchId,
    scheduleDate,
    driverId: portalDriver?.id || null,
    driverName: portalDriver?.name || null,
    helperId: portalHelper?.id || null,
    helperName: portalHelper?.name || null,
    fleetId,
    fleetCodeSnapshot: fleetCode,
    plateNumberSnapshot: plateNumber,
    areaTujuan,
    targetDepartTime: departTime.slice(0, 16),
    kmAwal: clean(sch?.crewOdometerStart) || null,
    kmAkhir: clean(sch?.crewOdometerEnd) || null,
    tripStatus: clean(sch?.status || 'scheduled') || 'scheduled',
    actualDeparture: toMysqlDateTimeStr(sch?.actualDeparture),
    actualArrival: toMysqlDateTimeStr(sch?.actualArrival),
    inspectionDone: sch?.crewInspectionDone ? 1 : 0,
    waybillValidated: sch?.crewWaybillValidated ? 1 : 0,
    hasPhoto
  };
}

async function syncDeliveryScheduleRow(connOrPool: any, sch: any): Promise<void> {
  if (!connOrPool || !sch?.id) return;
  const f = extractDeliveryScheduleFields(sch);
  if (!f.scheduleId) return;
  try {
    await connOrPool.execute(
      `INSERT INTO delivery_schedules (
         schedule_id, po_code, cabang_id, schedule_date, driver_id, driver_name,
         helper_id, helper_name, fleet_id, fleet_code_snapshot, plate_number_snapshot,
         area_tujuan, target_depart_time, km_awal, km_akhir, trip_status,
         actual_departure, actual_arrival, inspection_done, waybill_validated, has_photo
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         po_code=VALUES(po_code), cabang_id=VALUES(cabang_id), schedule_date=VALUES(schedule_date),
         driver_id=VALUES(driver_id), driver_name=VALUES(driver_name),
         helper_id=VALUES(helper_id), helper_name=VALUES(helper_name),
         fleet_id=VALUES(fleet_id), fleet_code_snapshot=VALUES(fleet_code_snapshot),
         plate_number_snapshot=VALUES(plate_number_snapshot), area_tujuan=VALUES(area_tujuan),
         target_depart_time=VALUES(target_depart_time), km_awal=VALUES(km_awal), km_akhir=VALUES(km_akhir),
         trip_status=VALUES(trip_status), actual_departure=VALUES(actual_departure),
         actual_arrival=VALUES(actual_arrival), inspection_done=VALUES(inspection_done),
         waybill_validated=VALUES(waybill_validated), has_photo=VALUES(has_photo), updated_at=NOW()`,
      [
        f.scheduleId,
        f.poCode,
        f.cabangId,
        f.scheduleDate,
        f.driverId,
        f.driverName,
        f.helperId,
        f.helperName,
        f.fleetId,
        f.fleetCodeSnapshot,
        f.plateNumberSnapshot,
        f.areaTujuan,
        f.targetDepartTime,
        f.kmAwal,
        f.kmAkhir,
        f.tripStatus,
        f.actualDeparture,
        f.actualArrival,
        f.inspectionDone,
        f.waybillValidated,
        f.hasPhoto
      ]
    );
  } catch {
    /* keep crew mutation resilient even if summary table DDL is pending */
  }
}

function rowToPortalSchedule(row: any): any {
  const scheduleDate =
    typeof row.schedule_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(row.schedule_date)
      ? row.schedule_date.slice(0, 10)
      : row.schedule_date instanceof Date && !Number.isNaN(row.schedule_date.getTime())
        ? `${row.schedule_date.getFullYear()}-${String(row.schedule_date.getMonth() + 1).padStart(2, '0')}-${String(row.schedule_date.getDate()).padStart(2, '0')}`
        : formatWibDateIso(row.schedule_date);
  const branchId = clean(row.cabang_id) || 'cab-banyuwangi';
  const resolvedDriverName = clean(row.driver_name) || clean(row.user_driver_name) || '';
  const resolvedHelperName = clean(row.helper_name) || clean(row.user_helper_name) || '';
  const driverObj = row.driver_id
    ? {
        id: clean(row.driver_id),
        name: resolvedDriverName || 'Driver',
        ...(clean(row.user_driver_phone) ? { phone: clean(row.user_driver_phone) } : {})
      }
    : undefined;
  const helperObj = row.helper_id
    ? {
        id: clean(row.helper_id),
        name: resolvedHelperName || 'Helper',
        ...(clean(row.user_helper_phone) ? { phone: clean(row.user_helper_phone) } : {})
      }
    : undefined;
  const fleetCode = clean(row.fleet_code_snapshot);
  const plate = clean(row.plate_number_snapshot) || clean(row.fleet_plate_number);
  const vehicleType = clean(row.fleet_vehicle_type);
  const fleetStatus = clean(row.fleet_status);
  const depIso = row.actual_departure ? new Date(row.actual_departure).toISOString() : undefined;
  const arrIso = row.actual_arrival ? new Date(row.actual_arrival).toISOString() : undefined;

  return {
    id: clean(row.schedule_id),
    schedule_id: clean(row.schedule_id),
    po_code: clean(row.po_code) || clean(row.schedule_id),
    cabang_id: branchId,
    schedule_date: scheduleDate,
    driver_id: clean(row.driver_id) || null,
    driver_name: resolvedDriverName || null,
    helper_id: clean(row.helper_id) || null,
    helper_name: resolvedHelperName || null,
    fleet_id: clean(row.fleet_id) || null,
    fleet_code_snapshot: fleetCode || null,
    plate_number_snapshot: plate || null,
    area_tujuan: clean(row.area_tujuan) || 'Area belum ditentukan',
    target_depart_time: clean(row.target_depart_time) || '07:30',
    km_awal: clean(row.km_awal) || null,
    km_akhir: clean(row.km_akhir) || null,
    trip_status: clean(row.trip_status) || 'scheduled',
    has_photo: Boolean(row.has_photo),
    // Normalized Schedule-compatible fields for existing frontend mappers
    trackingNumber: clean(row.po_code) || clean(row.schedule_id),
    originBranchId: branchId,
    branchId,
    originName: branchId === 'cab-sidoarjo' ? 'Gudang Sidoarjo' : 'Gudang Nusantara',
    deliveryDate: scheduleDate,
    departureDate: scheduleDate,
    departureTime: clean(row.target_depart_time) || '07:30',
    areaName: clean(row.area_tujuan) || 'Area belum ditentukan',
    fleetId: clean(row.fleet_id) || undefined,
    armada: fleetCode || plate || undefined,
    fleet:
      clean(row.fleet_id) || fleetCode || plate
        ? {
            id: clean(row.fleet_id) || undefined,
            initialCode: fleetCode || undefined,
            plateNumber: plate || undefined,
            vehicleType: vehicleType || undefined,
            status: fleetStatus || undefined,
            branchId
          }
        : undefined,
    portalCrewId: driverObj?.id || '',
    portalCrew: driverObj,
    crewId: driverObj?.id || '',
    crew: driverObj,
    portalCrewHelperId: helperObj?.id,
    portalCrewHelper: helperObj,
    crewHelperId: helperObj?.id,
    crewHelper: helperObj,
    status: clean(row.trip_status) || 'scheduled',
    actualDeparture: depIso,
    actualArrival: arrIso,
    crewOdometerStart: clean(row.km_awal) || undefined,
    crewOdometerEnd: clean(row.km_akhir) || undefined,
    crewInspectionDone: Boolean(row.inspection_done),
    crewWaybillValidated: Boolean(row.waybill_validated),
    hasPhoto: Boolean(row.has_photo),
    createdAt: scheduleDate ? `${scheduleDate}T00:00:00.000Z` : ''
  };
}

function currentCrewPosition(schedule: any, actor: any): Position | null {
  const mine = ident(actor?.id);
  const name = clean(actor?.full_name || actor?.fullName).toLocaleLowerCase('id-ID');
  const match = (member: { id: string; name: string } | null) => {
    if (!member) return false;
    const sourceId = ident(member.id);
    return Boolean(mine.length >= 3 && sourceId === mine) ||
      Boolean(name.length >= 4 && clean(member.name).toLocaleLowerCase('id-ID') === name);
  };
  if (match(getPortalSlotMember(schedule, 'driver'))) return 'driver';
  if (match(getPortalSlotMember(schedule, 'helper'))) return 'helper';
  return null;
}

function requiredActor(req: any, res: any): any | null {
  const actor = req.authUser;
  if (!actor || !ALLOWED_CREW_ROLES.has(String(actor.role)) || actor.status !== 'approved') {
    res.status(403).json({ success: false, error: 'Akun Driver atau Helper yang disetujui diperlukan.' });
    return null;
  }
  return actor;
}

function checkLocation(input: unknown) {
  const p = input && typeof input === 'object' ? input as any : null;
  const latitude = Number(p?.latitude), longitude = Number(p?.longitude), accuracy = Number(p?.accuracy);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
      !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 5000) return null;
  return { latitude, longitude, accuracy };
}

const REQUIRED_VEHICLE_CHECKLIST = [
  { key: 'oli_mesin', label: 'Oli Mesin', requiresPhoto: true, options: ['Normal', 'Tidak Normal'] },
  { key: 'air_radiator', label: 'Air Radiator', requiresPhoto: true, options: ['Normal', 'Tidak Normal'] },
  { key: 'air_aki', label: 'Air Aki', requiresPhoto: false, options: ['Normal', 'Tidak Normal'] },
  { key: 'rem_minyak_rem', label: 'Rem Mobil & Minyak Rem', requiresPhoto: true, options: ['Normal', 'Tidak Normal'] },
  { key: 'kebersihan_kabin', label: 'Kebersihan Kabin', requiresPhoto: true, options: ['Bersih', 'Tidak'] },
  { key: 'inventaris_mobil', label: 'Inventaris Mobil', requiresPhoto: false, options: ['Normal', 'Tidak Normal'] },
  { key: 'ban_cadangan', label: 'Ban Cadangan', requiresPhoto: false, options: ['Ada', 'Tidak Ada'] }
] as const;

function validateAndNormalizeChecklist(raw: unknown) {
  if (!Array.isArray(raw)) {
    throw Object.assign(new Error('Pemeriksaan armada wajib diisi lengkap.'), { status: 422 });
  }
  const byKey = new Map<string, any>();
  for (const item of raw) {
    if (item && typeof item === 'object' && typeof (item as any).key === 'string') {
      byKey.set((item as any).key, item);
    }
  }
  const missingPhotos: string[] = [];
  const unselected: string[] = [];
  const normalized: any[] = [];
  for (const def of REQUIRED_VEHICLE_CHECKLIST) {
    const entry = byKey.get(def.key);
    const chosen = clean(entry?.status);
    if (!(def.options as readonly string[]).includes(chosen)) {
      unselected.push(def.label);
      continue;
    }
    if (def.requiresPhoto) {
      const photo = typeof entry.photo === 'string' ? entry.photo.trim() : '';
      if (!/^data:image\/(jpeg|png|webp);base64,/i.test(photo) || photo.length < 80) {
        missingPhotos.push(def.label);
        continue;
      }
      if (photo.length > 3_500_000) {
        throw Object.assign(new Error(`Foto ${def.label} terlalu besar.`), { status: 413 });
      }
      const itemGps = checkLocation(entry.gps) || undefined;
      normalized.push({
        key: def.key,
        label: def.label,
        status: chosen,
        checked: true,
        requiresPhoto: true,
        photo,
        photoAttached: true,
        capturedAt: clean(entry.capturedAt) || new Date().toISOString(),
        ...(itemGps ? { gps: itemGps } : {})
      });
    } else {
      normalized.push({
        key: def.key,
        label: def.label,
        status: chosen,
        checked: true,
        requiresPhoto: false
      });
    }
  }
  if (missingPhotos.length > 0) {
    throw Object.assign(new Error(`Foto bukti wajib belum lengkap: ${missingPhotos.join(', ')}.`), { status: 422 });
  }
  if (unselected.length > 0) {
    throw Object.assign(new Error(`Pilihan pemeriksaan belum diisi: ${unselected.join(', ')}.`), { status: 422 });
  }
  return normalized;
}

const DEPARTURE_SIGNATURE_KEYS = ['spvLogistik', 'spvOperasional', 'security', 'crew'] as const;

function validateAndNormalizeDepartureForm(raw: unknown, trip: any, actor: any, now: string, gps: { latitude: number; longitude: number; accuracy: number }) {
  if (!raw || typeof raw !== 'object') {
    throw Object.assign(new Error('Form Keluar beserta 4 tanda tangan digital wajib dilengkapi.'), { status: 422 });
  }
  const input = raw as any;
  const signatures: Record<string, string> = {};
  for (const key of DEPARTURE_SIGNATURE_KEYS) {
    const val = typeof input.signatures?.[key] === 'string' ? input.signatures[key].trim() : '';
    if (!/^data:image\/(png|jpeg|webp);base64,/i.test(val) || val.length < 120) {
      throw Object.assign(new Error('Seluruh 4 kotak tanda tangan (SPV Logistik, SPV Operasional, Security, Driver/Helper) wajib diisi.'), { status: 422 });
    }
    if (val.length > 500_000) {
      throw Object.assign(new Error('Ukuran gambar tanda tangan terlalu besar.'), { status: 413 });
    }
    signatures[key] = val;
  }
  const signerNames: Record<string, string> = {};
  if (input.signerNames && typeof input.signerNames === 'object') {
    for (const key of DEPARTURE_SIGNATURE_KEYS) {
      const n = clean(input.signerNames[key]);
      if (n) signerNames[key] = n.slice(0, 120);
    }
  }
  const wibTime = new Date(now).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
    hour12: false
  }).replace('.', ':');
  const wibDate = new Date(now).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta'
  });
  return {
    summary: {
      branchName: clean(input.summary?.branchName) || clean(trip?.originName) || '-',
      driverName: clean(input.summary?.driverName) || clean(trip?.portalCrew?.name || trip?.crew?.name) || '-',
      helperName: clean(input.summary?.helperName) || clean(trip?.portalCrewHelper?.name || trip?.crewHelper?.name) || '-',
      fleetLabel: clean(input.summary?.fleetLabel) || clean(trip?.fleet?.initialCode || trip?.armada || trip?.fleet?.plateNumber) || '-',
      departureTime: clean(input.summary?.departureTime) || `${wibTime} WIB`,
      areaName: clean(input.summary?.areaName) || clean(trip?.areaName || trip?.store?.storeName) || '-',
      recordedAt: now,
      recordedAtWib: clean(input.summary?.recordedAtWib) || `${wibTime} WIB · ${wibDate}`
    },
    checks: {
      waybillMatch: true,
      documentsReady: true
    },
    signerNames,
    signatures,
    signedAt: now,
    signedBy: clean(actor?.full_name || actor?.fullName) || 'Kru AKK',
    gps
  };
}

export function registerCrewClaimRoutes(app: Express, opts: CrewApiOptions): void {

  const ensureOverrideTable = async (conn: any) => {
    await conn.execute(`CREATE TABLE IF NOT EXISTS schedule_override_requests (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      schedule_id VARCHAR(128) NOT NULL,
      crew_id VARCHAR(128) NOT NULL,
      crew_name VARCHAR(190) NOT NULL,
      crew_role VARCHAR(64) NOT NULL,
      active_schedule_id VARCHAR(128) NULL,
      reason VARCHAR(500) NOT NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      approved_by_id VARCHAR(128) NULL,
      approved_by_name VARCHAR(190) NULL,
      approved_by_role VARCHAR(64) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      approved_at TIMESTAMP NULL DEFAULT NULL,
      INDEX idx_override_lookup (schedule_id, crew_id, status),
      INDEX idx_override_status (status, created_at),
      INDEX idx_override_crew (crew_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await conn.execute(`CREATE TABLE IF NOT EXISTS schedule_override_audit_logs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      request_id BIGINT UNSIGNED NOT NULL,
      action ENUM('requested','approved','rejected') NOT NULL,
      actor_id VARCHAR(128) NOT NULL,
      actor_name VARCHAR(190) NOT NULL,
      actor_role VARCHAR(64) NOT NULL,
      details VARCHAR(500) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_override_audit_request (request_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  };
  const isOverrideApprover = (actor: any) =>
    ['super_admin', 'spv_logistik'].includes(String(actor?.role || '').toLowerCase()) &&
    String(actor?.status || '').toLowerCase() === 'approved';
  const actorRoleLabel = (actor: any) => String(actor?.role || '').toUpperCase();
  const readBranchStateUserPerms = async (userId: string): Promise<Record<string, any> | null> => {
    if (!userId) return null;
    let conn: any = null;
    try {
      let state: any = null;
      if (isDatabaseConfigured()) {
        conn = await getDbPool().getConnection();
        const [rows] = await conn.execute('SELECT state_json FROM app_state WHERE state_key=? LIMIT 1', ['branch_state_payload']);
        state = jsonValue((rows as any[])[0]?.state_json);
      } else if (isPreviewRuntime) {
        state = readLocalAppState('branch_state_payload');
      }
      const map = state?.userBranchPerms;
      if (map && typeof map === 'object' && map[userId] && typeof map[userId] === 'object') {
        return map[userId];
      }
    } catch {} finally {
      if (conn) conn.release();
    }
    return null;
  };

  const readSchedulesPayload = async (): Promise<any> => {
    if (isDatabaseConfigured()) {
      const pool = getDbPool();
      const [rows] = await pool.execute('SELECT state_json FROM app_state WHERE state_key=? LIMIT 1', ['schedules_payload']);
      return jsonValue((rows as any[])[0]?.state_json) || {};
    }
    if (!isPreviewRuntime) throw Object.assign(new Error('Database belum siap.'), { status: 503 });
    const fromMemory = opts.getSchedulesPayload ? await opts.getSchedulesPayload() : null;
    if (fromMemory && typeof fromMemory === 'object') return fromMemory;
    return readLocalAppState('schedules_payload') || {};
  };

  const mutateSchedulesPayload = async <T>(
    mutator: (payload: any, conn: any | null) => Promise<T> | T
  ): Promise<{ payload: any; result: T }> => {
    if (isDatabaseConfigured()) {
      let conn: any;
      try {
        conn = await getDbPool().getConnection();
        await conn.beginTransaction();
        const [rows] = await conn.execute('SELECT state_json FROM app_state WHERE state_key=? LIMIT 1 FOR UPDATE', ['schedules_payload']);
        const payload = jsonValue((rows as any[])[0]?.state_json);
        if (!payload || !Array.isArray(payload.schedules)) throw Object.assign(new Error('Jadwal belum tersedia.'), { status: 404 });
        const result = await mutator(payload, conn);
        await conn.execute('UPDATE app_state SET state_json=?,updated_at=NOW() WHERE state_key=?', [JSON.stringify(payload), 'schedules_payload']);
        await conn.commit();
        opts.onSchedulesChanged(payload);
        return { payload, result };
      } catch (error) {
        if (conn) try { await conn.rollback(); } catch {}
        throw error;
      } finally {
        if (conn) conn.release();
      }
    }
    if (!isPreviewRuntime) throw Object.assign(new Error('Database belum siap.'), { status: 503 });
    return runSerializedLocal(async () => {
      const fromMemory = opts.getSchedulesPayload ? await opts.getSchedulesPayload() : null;
      const source = (fromMemory && typeof fromMemory === 'object' ? fromMemory : null) || readLocalAppState('schedules_payload');
      const payload = source && Array.isArray(source.schedules) ? JSON.parse(JSON.stringify(source)) : null;
      if (!payload || !Array.isArray(payload.schedules)) throw Object.assign(new Error('Jadwal belum tersedia.'), { status: 404 });
      const result = await mutator(payload, null);
      writeLocalAppState('schedules_payload', payload);
      opts.onSchedulesChanged(payload);
      return { payload, result };
    });
  };

  app.get('/api/crew-assignments', opts.requireAuth, async (req: any, res: any) => {
    /* AKK_CREW_MONITOR_V70 */
    const actor = req.authUser;
    if (!actor || actor.status !== 'approved') {
      return res.status(403).json({ success: false, error: 'Akun yang disetujui diperlukan.' });
    }
    if (!ALLOWED_CREW_ROLES.has(String(actor.role)) && actor.role !== 'super_admin' &&
        !['cab-sidoarjo', 'cab-banyuwangi'].some(branch => branchAllowed(actor, branch, false))) {
      return res.status(403).json({ success: false, error: 'Akses Portal Driver tidak tersedia.' });
    }
    if (!isDatabaseConfigured() && !isPreviewRuntime) return res.status(503).json({ success: false, error: 'Database belum siap.' });
    try {
      const [payload, actorBranchStatePerms] = await Promise.all([
        readSchedulesPayload(),
        readBranchStateUserPerms(clean(actor.id))
      ]);
      const schedules = Array.isArray(payload.schedules) ? payload.schedules : [];
      const earliest = Date.now() - 95 * 86400000, latest = Date.now() + 65 * 86400000;
      const checkBranch = (branch: string) => branchAllowed(actor, branch, false, actorBranchStatePerms);
      const ownBranch = schedules.filter((s: any) => {
        const branch = scheduleBranch(s);
        // V70 prebuild anchor: branchAllowed(actor, branch)
        if (!branch || !checkBranch(branch)) return false;
        // Do not hide an unfinished assignment merely because it is outside the normal date window.
        if (ALLOWED_CREW_ROLES.has(String(actor.role)) && clean(s.status).toLowerCase() !== 'delivered' && currentCrewPosition(s, actor)) return true;
        const date = new Date(s.departureDate || s.deliveryDate || 0).getTime();
        return date > earliest && date < latest;
      });
      const allowedIds = new Set(ownBranch.map((row: any) => clean(row.id)));
      const byTracking = new Map(ownBranch.filter((row: any) => clean(row.trackingNumber)).map((row: any) => [clean(row.trackingNumber), clean(row.id)]));
      const allReports = await opts.getReports();
      const reportMeta = (Array.isArray(allReports) ? allReports : [])
        .filter((r: any) => {
          const scheduleId = clean(r.scheduleId);
          const tracking = clean(r.trackingNumber);
          return scheduleId ? allowedIds.has(scheduleId) : Boolean(tracking && byTracking.has(tracking));
        })
        .slice(0, 300)
        .map((r: any) => ({
          id: r.id,
          scheduleId: clean(r.scheduleId) || byTracking.get(clean(r.trackingNumber)),
          deliveryId: clean(r.deliveryId || r.scheduleId) || byTracking.get(clean(r.trackingNumber)),
          type: r.reportType || r.type,
          category: r.category,
          note: r.notes || r.note || '',
          by: r.reportedByName || r.actorName || r.driverName || '',
          driverName: r.driverName || '',
          helperName: r.helperName || '',
          userRole: r.userRole || '',
          at: r.timestamp || r.createdAt || '',
          areaName: r.areaName || r.area || '',
          customerOutletName: r.customerOutletName || '',
          customerQueueStatus: r.customerQueueStatus || '',
          status: r.status || 'pending',
          solution: r.solution || '',
          solutionBy: r.solutionBy || '',
          solutionAt: r.solutionAt || '',
          driverAcknowledged: Boolean(r.driverAcknowledged || r.isReadByCrew || r.is_read_by_crew),
          driverAcknowledgedAt: r.driverAcknowledgedAt || r.readByCrewAt || undefined,
          isReadByCrew: Boolean(r.isReadByCrew || r.is_read_by_crew || r.driverAcknowledged),
          is_read_by_crew: Boolean(r.is_read_by_crew || r.isReadByCrew || r.driverAcknowledged),
          readByCrewName: r.readByCrewName || undefined,
          readByCrewAt: r.readByCrewAt || r.driverAcknowledgedAt || undefined,
          branchId: r.branchId || r.cabangId || undefined,
          fleetId: r.fleetId || undefined,
          plateNumber: r.plateNumber || '',
          fuelLocation: r.fuelLocation || undefined,
          googleMapsUrl: r.googleMapsUrl || r.gmapsUrl || undefined,
          gmapsUrl: r.gmapsUrl || r.googleMapsUrl || undefined,
          gpsStatus: r.gpsStatus || undefined,
          distanceFromStationMeters:
            r.distanceFromStationMeters != null ? Number(r.distanceFromStationMeters) : undefined,
          gpsAccuracyMeters:
            r.gpsAccuracyMeters != null
              ? Number(r.gpsAccuracyMeters)
              : r.gpsAccuracy != null
              ? Number(r.gpsAccuracy)
              : undefined,
          photoAttached: Boolean(r.photoUrl || r.photos?.length || r.photoUrls?.length || r.hasPhoto || r.has_photo),
          gps: r.gpsLatitude != null && r.gpsLongitude != null ? {
            latitude: Number(r.gpsLatitude), longitude: Number(r.gpsLongitude), accuracy: Number(r.gpsAccuracy || 0)
          } : undefined
        }));
      const portalSchedules = ownBranch.map(sanitizeScheduleForPortal);
      return res.json({ success: true, schedules: portalSchedules, reports: reportMeta });
    } catch (error: any) { return res.status(Number(error?.status) || 503).json({ success: false, error: 'Jadwal tidak dapat dibaca dari database.' }); }
  });

  /**
   * Isolated Driver Portal Endpoint (< 500ms load):
   * - Queries ONLY `delivery_schedules` lightly joined with `fleets` and `users`
   * - Filtered strictly to today & tomorrow WIB (Asia/Jakarta) or active trips (`in_transit`/`picked_up`)
   * - Zero writes inside GET; zero Base64 blobs in list response (only `has_photo` flag)
   * - Enforces active branch & crew access control server-side and always releases DB connection
   */
  app.get('/api/driver-portal/shipments', opts.requireAuth, async (req: any, res: any) => {
    const actor = req.authUser;
    if (!actor || actor.status !== 'approved') {
      return res.status(403).json({ success: false, error: 'Akun yang disetujui diperlukan.' });
    }
    const actorRole = String(actor.role || '');
    if (
      !ALLOWED_CREW_ROLES.has(actorRole) &&
      actorRole !== 'super_admin' &&
      actorRole !== 'spv_logistik' &&
      !['cab-sidoarjo', 'cab-banyuwangi'].some(branch => branchAllowed(actor, branch, false))
    ) {
      return res.status(403).json({ success: false, error: 'Akses Portal Driver tidak tersedia.' });
    }
    if (!isDatabaseConfigured() && !isPreviewRuntime) {
      return res.status(503).json({ success: false, error: 'Database belum siap.' });
    }

    let conn: any = null;
    try {
      const actorBranchStatePerms = await readBranchStateUserPerms(clean(actor.id));
      const allowedBranches = (['cab-banyuwangi', 'cab-sidoarjo'] as const).filter(b =>
        branchAllowed(actor, b, false, actorBranchStatePerms)
      );
      if (allowedBranches.length === 0) {
        return res.json({ success: true, shipments: [], schedules: [], activeDates: [] });
      }

      const { todayWib, tomorrowWib } = getTodayAndTomorrowWib();
      const requestedDate = clean(req.query?.date);
      const targetDates = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
        ? [requestedDate]
        : [todayWib, tomorrowWib];
      const includeHistory = clean(req.query?.includeHistory) === '1';

      const isCompletedTripStatus = (stRaw: unknown, actualArr?: unknown): boolean => {
        if (actualArr) return true;
        const st = clean(stRaw).toLowerCase();
        return ['delivered', 'terkirim', 'completed', 'selesai', 'returned', 'cancelled'].includes(st);
      };

      const isInProgressStatus = (stRaw: unknown): boolean => {
        const st = clean(stRaw).toLowerCase();
        return ['in_transit', 'picked_up', 'berangkat', 'dalam perjalanan'].includes(st);
      };

      let portalSchedules: any[] = [];

      if (isDatabaseConfigured()) {
        conn = await getDbPool().getConnection();
        const branchPlaceholders = allowedBranches.map(() => '?').join(',');
        const datePlaceholders = targetDates.map(() => '?').join(',');
        const actorIdent = ident(actor.id);
        const actorNameLower = clean(actor.full_name || actor.fullName).toLocaleLowerCase('id-ID');

        let sql = `
          SELECT
            ds.schedule_id, ds.po_code, ds.cabang_id,
            DATE_FORMAT(ds.schedule_date, '%Y-%m-%d') AS schedule_date,
            ds.driver_id, ds.driver_name, ds.helper_id, ds.helper_name,
            ds.fleet_id, ds.fleet_code_snapshot, ds.plate_number_snapshot,
            ds.area_tujuan, ds.target_depart_time, ds.km_awal, ds.km_akhir,
            ds.trip_status, ds.actual_departure, ds.actual_arrival,
            ds.inspection_done, ds.waybill_validated, ds.has_photo,
            fl.plate_number AS fleet_plate_number,
            fl.vehicle_type AS fleet_vehicle_type,
            fl.status AS fleet_status,
            ud.full_name AS user_driver_name,
            ud.phone AS user_driver_phone,
            uh.full_name AS user_helper_name,
            uh.phone AS user_helper_phone
          FROM delivery_schedules ds
          LEFT JOIN fleets fl ON fl.id = ds.fleet_id
          LEFT JOIN users ud ON (ud.id = ds.driver_id OR CONCAT('crw-', ud.id) = ds.driver_id)
          LEFT JOIN users uh ON (uh.id = ds.helper_id OR CONCAT('crw-', uh.id) = ds.helper_id)
          WHERE ds.cabang_id IN (${branchPlaceholders})
        `;
        const params: any[] = [...allowedBranches];

        if (includeHistory) {
          const earliest = addDaysWib(todayWib, -95);
          sql += ` AND (
            DATE(ds.schedule_date) IN (${datePlaceholders})
            OR DATE(ds.schedule_date) >= ?
            OR LOWER(COALESCE(ds.trip_status, 'scheduled')) IN ('in_transit', 'picked_up', 'berangkat', 'dalam perjalanan')
          ) ORDER BY DATE(ds.schedule_date) DESC, ds.target_depart_time ASC LIMIT 400`;
          params.push(...targetDates, earliest);
        } else {
          const sevenDaysAgo = addDaysWib(todayWib, -7);
          sql += ` AND (
            (
              DATE(ds.schedule_date) IN (${datePlaceholders})
              AND LOWER(COALESCE(ds.trip_status, 'scheduled')) NOT IN ('delivered', 'terkirim', 'completed', 'selesai', 'returned', 'cancelled')
              AND ds.actual_arrival IS NULL
            )
            OR (
              DATE(ds.schedule_date) >= ?
              AND LOWER(COALESCE(ds.trip_status, 'scheduled')) IN ('in_transit', 'picked_up', 'berangkat', 'dalam perjalanan')
            )
          ) ORDER BY DATE(ds.schedule_date) ASC, ds.target_depart_time ASC LIMIT 300`;
          params.push(...targetDates, sevenDaysAgo);
        }

        const [rows] = await conn.execute(sql, params);
        const mapped = (rows as any[]).map(rowToPortalSchedule);

        portalSchedules = ALLOWED_CREW_ROLES.has(actorRole)
          ? mapped.filter(item => {
              const isSameCrew =
                (actorIdent.length >= 3 &&
                  (ident(item.driver_id) === actorIdent || ident(item.helper_id) === actorIdent)) ||
                (actorNameLower.length >= 4 &&
                  (clean(item.driver_name).toLocaleLowerCase('id-ID') === actorNameLower ||
                    clean(item.helper_name).toLocaleLowerCase('id-ID') === actorNameLower));
              if (isSameCrew) return true;
              return targetDates.includes(item.schedule_date);
            })
          : mapped;
      } else {
        const payload = await readSchedulesPayload().catch(() => ({ schedules: [] }));
        const payloadSchedules = Array.isArray(payload?.schedules) ? payload.schedules : [];
        const earliestIso = addDaysWib(todayWib, -95);
        const latestIso = addDaysWib(todayWib, 65);
        const filtered = payloadSchedules.filter((s: any) => {
          const branch = scheduleBranch(s);
          if (!branch || !allowedBranches.includes(branch as any)) return false;
          const day = tripDayKey(s);
          const completed = isCompletedTripStatus(s.status, s.actualArrival);
          if (!completed) {
            if (ALLOWED_CREW_ROLES.has(actorRole) && currentCrewPosition(s, actor)) return true;
            if (isInProgressStatus(s.status)) return true;
            if (targetDates.includes(day)) return true;
          }
          if (includeHistory) {
            return Boolean(day && day >= earliestIso && day <= latestIso);
          }
          return !completed && targetDates.includes(day);
        });
        portalSchedules = filtered.map(sanitizeScheduleForPortal);
      }

      return res.json({
        success: true,
        activeDates: targetDates,
        shipments: portalSchedules,
        schedules: portalSchedules
      });
    } catch (error: any) {
      return res.status(Number(error?.status) || 503).json({
        success: false,
        error: 'Jadwal tidak dapat dibaca dari database.'
      });
    } finally {
      if (conn) conn.release();
    }
  });

  /**
   * Isolated Driver Portal Reports Endpoint:
   * - Returns lightweight report metadata (kendala, solusi SPV, absen toko, retur, BBM, form kirim)
   *   scoped to active portal branches & schedules without Base64 photo blobs.
   */
  app.get('/api/driver-portal/reports', opts.requireAuth, async (req: any, res: any) => {
    const actor = req.authUser;
    if (!actor || actor.status !== 'approved') {
      return res.status(403).json({ success: false, error: 'Akun yang disetujui diperlukan.' });
    }
    const actorRole = String(actor.role || '');
    if (
      !ALLOWED_CREW_ROLES.has(actorRole) &&
      actorRole !== 'super_admin' &&
      actorRole !== 'spv_logistik' &&
      !['cab-sidoarjo', 'cab-banyuwangi'].some(branch => branchAllowed(actor, branch, false))
    ) {
      return res.status(403).json({ success: false, error: 'Akses laporan Portal Driver tidak tersedia.' });
    }
    if (!isDatabaseConfigured() && !isPreviewRuntime) {
      return res.status(503).json({ success: false, error: 'Database belum siap.' });
    }

    let conn: any = null;
    try {
      const actorBranchStatePerms = await readBranchStateUserPerms(clean(actor.id));
      const allowedBranches = (['cab-banyuwangi', 'cab-sidoarjo'] as const).filter(b =>
        branchAllowed(actor, b, false, actorBranchStatePerms)
      );
      if (allowedBranches.length === 0) {
        return res.json({ success: true, reports: [] });
      }

      const { todayWib, tomorrowWib } = getTodayAndTomorrowWib();
      const requestedDate = clean(req.query?.date);
      const targetDates = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
        ? [requestedDate]
        : [todayWib, tomorrowWib];
      const includeHistory = clean(req.query?.includeHistory) === '1';

      const allowedIds = new Set<string>();
      const byTracking = new Map<string, string>();
      const allowedBranchSet = new Set<string>(allowedBranches);

      if (isDatabaseConfigured()) {
        conn = await getDbPool().getConnection();
        const branchPlaceholders = allowedBranches.map(() => '?').join(',');
        const datePlaceholders = targetDates.map(() => '?').join(',');
        const earliest = addDaysWib(todayWib, includeHistory ? -95 : -7);

        const [schedRows] = await conn.execute(
          `SELECT schedule_id, po_code
           FROM delivery_schedules
           WHERE cabang_id IN (${branchPlaceholders})
             AND (
               DATE(schedule_date) IN (${datePlaceholders})
               OR DATE(schedule_date) >= ?
               OR LOWER(COALESCE(trip_status, 'scheduled')) IN ('in_transit', 'picked_up', 'berangkat', 'dalam perjalanan')
             )
           LIMIT 500`,
          [...allowedBranches, ...targetDates, earliest]
        );
        for (const row of schedRows as any[]) {
          const sid = clean(row.schedule_id);
          const trk = clean(row.po_code);
          if (sid) allowedIds.add(sid);
          if (trk && sid) byTracking.set(trk, sid);
        }
      }

      const allReports = await opts.getReports();
      const windowEarliest = addDaysWib(todayWib, includeHistory ? -95 : -7);

      const reportMeta = (Array.isArray(allReports) ? allReports : [])
        .filter((r: any) => {
          if (!r || typeof r !== 'object') return false;
          const rBranch = clean(r.branchId || r.cabangId);
          if (rBranch && !allowedBranchSet.has(rBranch)) return false;

          const scheduleId = clean(r.scheduleId || r.deliveryId);
          const tracking = clean(r.trackingNumber);
          if (allowedIds.size > 0) {
            if (scheduleId && allowedIds.has(scheduleId)) return true;
            if (tracking && byTracking.has(tracking)) return true;
          }
          const rDay = formatWibDateIso(r.date || r.timestamp || r.createdAt);
          if (!rDay) return false;
          if (targetDates.includes(rDay)) return true;
          return !ALLOWED_CREW_ROLES.has(actorRole) && rDay >= windowEarliest;
        })
        .slice(0, 250)
        .map((r: any) => {
          const rawPhotos = Array.isArray(r.photoUrls) ? r.photoUrls.filter(Boolean) : [];
          const hasPhoto = Boolean(r.photoUrl || rawPhotos.length > 0 || r.hasPhoto || r.has_photo);
          const photoCount = rawPhotos.length || (r.photoUrl ? 1 : 0) || Number(r.photoCount || 0) || (hasPhoto ? 1 : 0);
          const resolvedScheduleId =
            clean(r.scheduleId || r.deliveryId) || byTracking.get(clean(r.trackingNumber)) || '';
          return {
            id: clean(r.id),
            scheduleId: resolvedScheduleId,
            deliveryId: clean(r.deliveryId || resolvedScheduleId),
            trackingNumber: clean(r.trackingNumber) || undefined,
            type: r.reportType || r.type || r.category,
            category: r.category,
            note: r.notes || r.note || '',
            by: r.reportedByName || r.actorName || r.driverName || '',
            driverName: r.driverName || '',
            helperName: r.helperName || '',
            userRole: r.userRole || '',
            at: r.timestamp || r.createdAt || '',
            date: r.date || formatWibDateIso(r.timestamp || r.createdAt) || '',
            areaName: r.areaName || r.area || '',
            customerOutletName: r.customerOutletName || '',
            customerQueueStatus: r.customerQueueStatus || '',
            invoiceNumber: r.invoiceNumber || undefined,
            issueItemName: r.issueItemName || undefined,
            issueQty: r.issueQty || undefined,
            fuelLocation: r.fuelLocation || undefined,
            fuelUrgentReason: r.fuelUrgentReason || undefined,
            status: r.status || 'pending',
            solution: r.solution || '',
            solutionBy: r.solutionBy || '',
            solutionAt: r.solutionAt || '',
            driverAcknowledged: Boolean(r.driverAcknowledged || r.isReadByCrew || r.is_read_by_crew),
            driverAcknowledgedAt: r.driverAcknowledgedAt || r.readByCrewAt || undefined,
            isReadByCrew: Boolean(r.isReadByCrew || r.is_read_by_crew || r.driverAcknowledged),
            is_read_by_crew: Boolean(r.is_read_by_crew || r.isReadByCrew || r.driverAcknowledged),
            readByCrewName: r.readByCrewName || undefined,
            readByCrewAt: r.readByCrewAt || r.driverAcknowledgedAt || undefined,
            branchId: r.branchId || r.cabangId || undefined,
            fleetId: r.fleetId || undefined,
            plateNumber: r.plateNumber || '',
            has_photo: hasPhoto,
            photoAttached: hasPhoto,
            photoCount,
            googleMapsUrl: r.googleMapsUrl || r.gmapsUrl || undefined,
            gmapsUrl: r.gmapsUrl || r.googleMapsUrl || undefined,
            gpsStatus: r.gpsStatus || undefined,
            distanceFromStationMeters:
              r.distanceFromStationMeters != null ? Number(r.distanceFromStationMeters) : undefined,
            gpsAccuracyMeters:
              r.gpsAccuracyMeters != null
                ? Number(r.gpsAccuracyMeters)
                : r.gpsAccuracy != null
                ? Number(r.gpsAccuracy)
                : undefined,
            latitude: r.latitude != null ? Number(r.latitude) : r.gpsLatitude != null ? Number(r.gpsLatitude) : undefined,
            longitude: r.longitude != null ? Number(r.longitude) : r.gpsLongitude != null ? Number(r.gpsLongitude) : undefined,
            gps:
              r.gpsLatitude != null && r.gpsLongitude != null
                ? {
                    latitude: Number(r.gpsLatitude),
                    longitude: Number(r.gpsLongitude),
                    accuracy: Number(r.gpsAccuracy || 0)
                  }
                : r.latitude != null && r.longitude != null
                ? {
                    latitude: Number(r.latitude),
                    longitude: Number(r.longitude),
                    accuracy: Number(r.gpsAccuracy || 0)
                  }
                : undefined
          };
        });

      return res.json({ success: true, activeDates: targetDates, reports: reportMeta });
    } catch (error: any) {
      return res.status(Number(error?.status) || 503).json({
        success: false,
        error: 'Laporan portal tidak dapat dibaca dari database.'
      });
    } finally {
      if (conn) conn.release();
    }
  });

  /**
   * On-Demand Photo Loader for Portal Driver & Pengiriman:
   * - Fetches Base64/photo evidence ONLY when user clicks "Lihat Foto"
   * - type: 'report' | 'checklist' | 'pod' | 'waybill' | 'fuel'
   */
  app.get('/api/driver-portal/photo/:type/:id', opts.requireAuth, async (req: any, res: any) => {
    const actor = req.authUser;
    if (!actor || actor.status !== 'approved') {
      return res.status(403).json({ success: false, error: 'Akun yang disetujui diperlukan.' });
    }
    const actorRole = String(actor.role || '');
    if (
      !ALLOWED_CREW_ROLES.has(actorRole) &&
      actorRole !== 'super_admin' &&
      actorRole !== 'spv_logistik' &&
      !['cab-sidoarjo', 'cab-banyuwangi'].some(branch => branchAllowed(actor, branch, false))
    ) {
      return res.status(403).json({ success: false, error: 'Akses foto Portal Driver tidak tersedia.' });
    }

    const photoType = clean(req.params?.type).toLowerCase();
    const targetId = clean(req.params?.id);
    if (!targetId || !['report', 'checklist', 'pod', 'waybill', 'fuel'].includes(photoType)) {
      return res.status(400).json({ success: false, error: 'Parameter jenis atau ID foto tidak valid.' });
    }
    if (!isDatabaseConfigured() && !isPreviewRuntime) {
      return res.status(503).json({ success: false, error: 'Database belum siap.' });
    }

    let conn: any = null;
    try {
      const actorBranchStatePerms = await readBranchStateUserPerms(clean(actor.id));
      const canReadBranch = (branchId?: string | null) =>
        !branchId || actorRole === 'super_admin' || branchAllowed(actor, branchId, false, actorBranchStatePerms);

      if (photoType === 'report') {
        const reports = await opts.getReports();
        const found = (Array.isArray(reports) ? reports : []).find((r: any) => r && clean(r.id) === targetId);
        if (!found) {
          return res.status(404).json({ success: false, error: 'Foto laporan tidak ditemukan.' });
        }
        const rBranch = clean(found.branchId || found.cabangId);
        if (rBranch && !canReadBranch(rBranch)) {
          return res.status(403).json({ success: false, error: 'Akses foto cabang ditolak.' });
        }
        const photoUrls: string[] = Array.isArray(found.photoUrls)
          ? found.photoUrls.filter(Boolean)
          : found.photoUrl
          ? [String(found.photoUrl)]
          : [];
        return res.json({
          success: true,
          id: targetId,
          type: photoType,
          photoUrl: found.photoUrl || photoUrls[0] || null,
          photoUrls
        });
      }

      if (photoType === 'fuel') {
        if (isDatabaseConfigured()) {
          conn = await getDbPool().getConnection();
          const [rows] = await conn.execute('SELECT id, payload_json FROM fuel_logs WHERE id = ? LIMIT 1', [targetId]);
          const row = (rows as any[])[0];
          if (!row) return res.status(404).json({ success: false, error: 'Foto BBM tidak ditemukan.' });
          const parsed = jsonValue(row.payload_json) || {};
          const urls = [parsed.receiptPhotoUrl, parsed.photoUrl, parsed.odometerPhotoUrl].filter(
            (u: any) => typeof u === 'string' && u.length > 0
          );
          return res.json({
            success: true,
            id: targetId,
            type: photoType,
            photoUrl: urls[0] || null,
            photoUrls: urls
          });
        }
        return res.status(404).json({ success: false, error: 'Foto BBM tidak tersedia.' });
      }

      // 'checklist' | 'pod' | 'waybill' -> lookup schedule payload from `schedules` table (or preview app_state)
      let sch: any = null;
      if (isDatabaseConfigured()) {
        conn = await getDbPool().getConnection();
        const [rows] = await conn.execute('SELECT id, cabang_id, payload_json FROM schedules WHERE id = ? LIMIT 1', [targetId]);
        const row = (rows as any[])[0];
        if (row) {
          sch = jsonValue(row.payload_json) || {};
          if (!canReadBranch(clean(row.cabang_id) || scheduleBranch(sch))) {
            return res.status(403).json({ success: false, error: 'Akses foto cabang ditolak.' });
          }
        }
      }
      if (!sch && isPreviewRuntime) {
        const payload = await readSchedulesPayload().catch(() => ({ schedules: [] }));
        sch = (Array.isArray(payload?.schedules) ? payload.schedules : []).find((s: any) => clean(s?.id) === targetId);
        if (sch && !canReadBranch(scheduleBranch(sch))) {
          return res.status(403).json({ success: false, error: 'Akses foto cabang ditolak.' });
        }
      }
      if (!sch) {
        return res.status(404).json({ success: false, error: 'Data foto kiriman tidak ditemukan.' });
      }

      if (photoType === 'checklist') {
        const items = Array.isArray(sch.crewInspectionChecklist)
          ? sch.crewInspectionChecklist.map((it: any) => ({
              key: it?.key,
              label: it?.label,
              status: it?.status,
              photo: it?.photo || null,
              capturedAt: it?.capturedAt || null
            }))
          : [];
        const urls = items.map((it: any) => it.photo).filter(Boolean);
        return res.json({
          success: true,
          id: targetId,
          type: photoType,
          items,
          photoUrl: urls[0] || null,
          photoUrls: urls
        });
      }

      if (photoType === 'waybill') {
        const sigs = sch.departureValidation?.signatures || {};
        const urls = Object.values(sigs).filter((u: any) => typeof u === 'string' && u.length > 0);
        return res.json({
          success: true,
          id: targetId,
          type: photoType,
          departureValidation: sch.departureValidation || null,
          photoUrl: urls[0] || null,
          photoUrls: urls
        });
      }

      // photoType === 'pod'
      const podUrls = [
        sch.podPhotoUrl,
        sch.photoUrl,
        ...(Array.isArray(sch.photos) ? sch.photos : [])
      ].filter((u: any) => typeof u === 'string' && u.length > 0);
      return res.json({
        success: true,
        id: targetId,
        type: photoType,
        photoUrl: podUrls[0] || null,
        photoUrls: podUrls
      });
    } catch (error: any) {
      return res.status(Number(error?.status) || 503).json({
        success: false,
        error: 'Gagal memuat foto dari database.'
      });
    } finally {
      if (conn) conn.release();
    }
  });

  /**
   * PATCH /api/driver-portal/shipments/:id/status
   * Single centralized status transition endpoint for Driver & Helper:
   * 'scheduled' -> 'in_transit' (Berangkat) -> 'delivered' (Tiba di Gudang) + optional kmEnd
   */
  app.patch('/api/driver-portal/shipments/:id/status', opts.requireAuth, async (req: any, res: any) => {
    const actor = requiredActor(req, res);
    if (!actor) return;

    const rawAction = clean(req.body?.action || req.body?.status).toLowerCase();
    const normalizedAction: 'depart' | 'arrive' | null =
      rawAction === 'depart' || rawAction === 'in_transit' || rawAction === 'going'
        ? 'depart'
        : rawAction === 'arrive' || rawAction === 'delivered' || rawAction === 'returned'
        ? 'arrive'
        : null;

    if (!normalizedAction) {
      return res.status(400).json({ success: false, error: 'Status kiriman tidak dikenali.' });
    }
    const gps = checkLocation(req.body?.gps);
    if (!gps) {
      return res.status(422).json({ success: false, error: 'GPS aktual diperlukan. Aktifkan izin lokasi.' });
    }
    if (!isDatabaseConfigured() && !isPreviewRuntime) {
      return res.status(503).json({ success: false, error: 'Database belum siap.' });
    }

    try {
      const actorBranchStatePerms = await readBranchStateUserPerms(clean(actor.id));
      const { result } = await mutateSchedulesPayload(async (payload, conn) => {
        const trip = payload.schedules.find((s: any) => clean(s?.id) === clean(req.params.id));
        if (!trip) throw Object.assign(new Error('Kiriman tidak ditemukan.'), { status: 404 });
        const branchId = scheduleBranch(trip);
        if (!branchId || !branchAllowed(actor, branchId, true, actorBranchStatePerms)) {
          throw Object.assign(new Error('Akses cabang tidak sesuai.'), { status: 403 });
        }
        const role = currentCrewPosition(trip, actor);
        if (!role) throw Object.assign(new Error('Kamu belum terdaftar di kiriman ini.'), { status: 403 });
        if (!trip.crewId || !trip.crewHelperId) {
          throw Object.assign(new Error('Driver dan Helper harus lengkap.'), { status: 409 });
        }

        const currentStatus = String(trip.status || 'scheduled').toLowerCase();
        if (normalizedAction === 'depart' && currentStatus !== 'scheduled') {
          throw Object.assign(new Error('Kiriman sudah berangkat.'), { status: 409 });
        }
        if (
          normalizedAction === 'depart' &&
          (!trip.crewOdometerStart || !trip.crewInspectionDone || !trip.crewWaybillValidated)
        ) {
          throw Object.assign(
            new Error('Selesaikan KM awal, cek kendaraan, dan validasi SJ dahulu.'),
            { status: 409 }
          );
        }
        if (
          normalizedAction === 'arrive' &&
          currentStatus !== 'in_transit' &&
          currentStatus !== 'picked_up'
        ) {
          throw Object.assign(new Error('Kiriman belum berangkat atau sudah selesai.'), { status: 409 });
        }

        const now = new Date().toISOString();
        trip.status = normalizedAction === 'depart' ? 'in_transit' : 'delivered';
        if (normalizedAction === 'depart') {
          trip.actualDeparture = now;
        } else {
          trip.actualArrival = now;
          const kmEndNum = Number(req.body?.kmEnd);
          if (Number.isFinite(kmEndNum) && kmEndNum > 0 && kmEndNum <= 99999999) {
            const startNum = Number(trip.crewOdometerStart || 0);
            if (startNum > 0 && kmEndNum <= startNum) {
              throw Object.assign(
                new Error(`KM akhir harus lebih besar dari KM awal (${startNum.toLocaleString('id-ID')} km).`),
                { status: 400 }
              );
            }
            trip.crewOdometerEnd = String(kmEndNum);
            trip.crewOdometerEndAt = now;
          }
        }

        trip.crewFieldEvents = (Array.isArray(trip.crewFieldEvents) ? trip.crewFieldEvents : []).slice(
          -(MAX_REPORT_EVENTS - 1)
        );
        trip.crewFieldEvents.push({
          action: normalizedAction,
          actorId: clean(actor.id),
          actorName: clean(actor.full_name),
          position: role,
          gps,
          at: now
        });
        trip.updatedAt = now;
        payload.updatedAt = now;

        if (conn) {
          await conn.execute(
            'UPDATE schedules SET status=?,actual_arrival=?,payload_json=?,updated_at=NOW() WHERE id=?',
            [
              trip.status,
              trip.actualArrival ? new Date(trip.actualArrival).toISOString().slice(0, 19).replace('T', ' ') : null,
              JSON.stringify(trip),
              trip.id
            ]
          );
          await syncDeliveryScheduleRow(conn, trip);
        }

        return {
          scheduleId: trip.id,
          action: normalizedAction,
          status: trip.status,
          at: now,
          gpsAccuracy: gps.accuracy,
          shipment: sanitizeScheduleForPortal(trip),
          tripSnapshot: JSON.parse(JSON.stringify(trip))
        };
      });

      if (opts.upsertDepartureShift && result.tripSnapshot) {
        await opts
          .upsertDepartureShift({
            trip: result.tripSnapshot,
            action: normalizedAction,
            actor,
            now: result.at,
            gps
          })
          .catch(err => console.warn('[Crew Shift Sync Warning]', err?.message || err));
      }

      const { tripSnapshot: _omitTripSnapshot, ...clientResult } = result;
      return res.json({ success: true, ...clientResult });
    } catch (error: any) {
      const status = Number(error?.status) || 503;
      return res.status(status).json({
        success: false,
        error: status === 503 ? 'Perubahan status gagal disimpan.' : error.message
      });
    }
  });


  // Crew request for a one-time V71 exception. The active assignment is still
  // enforced unless an approved request exists for this exact crew + schedule.
  app.get('/api/crew-assignments/:id/override-request', opts.requireAuth, async (req: any, res: any) => {
    const actor = requiredActor(req, res);
    if (!actor) return;
    if (!isDatabaseConfigured()) return res.status(503).json({ success:false,error:'Database belum siap.' });
    let conn: any;
    try {
      conn = await getDbPool().getConnection();
      await ensureOverrideTable(conn);
      const [rows]: any = await conn.execute(
        `SELECT id,status FROM schedule_override_requests WHERE schedule_id=? AND crew_id=? ORDER BY id DESC LIMIT 1`,
        [clean(req.params.id), clean(actor.id)]
      );
      return res.json({ success:true,status:rows?.[0]?.status || 'none',requestId:rows?.[0]?.id });
    } catch { return res.status(500).json({success:false,error:'Gagal memeriksa status izin.'}); }
    finally { conn?.release?.(); }
  });

  app.post('/api/crew-assignments/:id/override-request', opts.requireAuth, async (req: any, res: any) => {
    const actor = requiredActor(req, res);
    if (!actor) return;
    const reason = clean(req.body?.reason).slice(0, 500);
    if (reason.length < 5) return res.status(400).json({ success: false, error: 'Alasan minimal 5 karakter.' });
    if (!isDatabaseConfigured()) return res.status(503).json({ success: false, error: 'Database belum siap.' });
    let conn: any;
    try {
      conn = await getDbPool().getConnection();
      await ensureOverrideTable(conn);
      const [scheduleRows]: any = await conn.execute('SELECT id, payload_json FROM schedules WHERE id=? LIMIT 1', [clean(req.params.id)]);
      const target = jsonValue(scheduleRows?.[0]?.payload_json);
      if (!target) return res.status(404).json({ success: false, error: 'Jadwal tujuan tidak ditemukan.' });
      const branchId = scheduleBranch(target);
      const branchPerms = await readBranchStateUserPerms(clean(actor.id));
      if (!branchId || !branchAllowed(actor, branchId, true, branchPerms)) return res.status(403).json({ success: false, error: 'Akses cabang kiriman ditolak.' });
      const [activeRows]: any = await conn.execute(
        `SELECT id, payload_json FROM schedules WHERE LOWER(COALESCE(status,'')) NOT IN ('delivered','completed','returned')`
      );
      const active = (activeRows || []).map((r: any) => jsonValue(r.payload_json)).find((s: any) =>
        s && clean(s.id) !== clean(target.id) && clean(s.status).toLowerCase() !== 'delivered' && currentCrewPosition(s, actor));
      const [existing]: any = await conn.execute(
        `SELECT id,status FROM schedule_override_requests WHERE schedule_id=? AND crew_id=? AND status='pending' ORDER BY id DESC LIMIT 1`,
        [clean(target.id), clean(actor.id)]
      );
      if (existing?.length) return res.json({ success: true, requestId: existing[0].id, status: 'pending' });
      const [result]: any = await conn.execute(
        `INSERT INTO schedule_override_requests (schedule_id,crew_id,crew_name,crew_role,active_schedule_id,reason,status)
         VALUES (?,?,?,?,?,?,'pending')`,
        [clean(target.id), clean(actor.id), clean(actor.full_name || actor.fullName), actorRoleLabel(actor), active?.id || null, reason]
      );
      await conn.execute(
        `INSERT INTO schedule_override_audit_logs (request_id,action,actor_id,actor_name,actor_role,details) VALUES (?,'requested',?,?,?,?)`,
        [result.insertId, clean(actor.id), clean(actor.full_name || actor.fullName), actorRoleLabel(actor), reason]
      );
      return res.json({ success: true, requestId: result.insertId, status: 'pending' });
    } catch (error: any) {
      return res.status(500).json({ success: false, error: 'Gagal mengajukan izin override.' });
    } finally { conn?.release?.(); }
  });

  app.get('/api/crew-assignments/override-requests', opts.requireAuth, async (req: any, res: any) => {
    const actor = req.authUser;
    if (!isOverrideApprover(actor)) return res.status(403).json({ success: false, error: 'Hanya Super Admin atau SPV Logistik yang dapat melihat permintaan izin.' });
    if (!isDatabaseConfigured()) return res.status(503).json({ success: false, error: 'Database belum siap.' });
    let conn: any;
    try {
      conn = await getDbPool().getConnection();
      await ensureOverrideTable(conn);
      const [rows]: any = await conn.execute(
        `SELECT r.*, s.payload_json AS target_payload, a.payload_json AS active_payload FROM schedule_override_requests r
         LEFT JOIN schedules s ON s.id=r.schedule_id LEFT JOIN schedules a ON a.id=r.active_schedule_id
         WHERE r.status='pending' ORDER BY r.created_at ASC`
      );
      const branchPerms = await readBranchStateUserPerms(clean(actor.id));
      const visible = (rows || []).filter((r: any) => {
        const target = jsonValue(r.target_payload);
        const branch = scheduleBranch(target);
        return String(actor.role).toLowerCase() === 'super_admin' || (branch && branchAllowed(actor, branch, false, branchPerms));
      }).map((r: any) => {
        const target = jsonValue(r.target_payload);
        return { id: r.id, scheduleId: r.schedule_id, crewId: r.crew_id, crewName: r.crew_name,
          crewRole: r.crew_role, activeScheduleId: r.active_schedule_id, reason: r.reason,
          status: r.status, createdAt: r.created_at, targetArea: target?.areaName || target?.store?.storeName || '-', activeArea: jsonValue(r.active_payload)?.areaName || jsonValue(r.active_payload)?.store?.storeName || '-' };
      });
      return res.json({ success: true, requests: visible });
    } catch {
      return res.status(500).json({ success: false, error: 'Gagal memuat permintaan izin.' });
    } finally { conn?.release?.(); }
  });

  app.post('/api/crew-assignments/override-requests/:requestId/decision', opts.requireAuth, async (req: any, res: any) => {
    const actor = req.authUser;
    if (!isOverrideApprover(actor)) return res.status(403).json({ success: false, error: 'Hanya Super Admin atau SPV Logistik yang dapat menyetujui izin.' });
    const decision = clean(req.body?.decision);
    if (!['approved','rejected'].includes(decision)) return res.status(400).json({ success: false, error: 'Keputusan tidak valid.' });
    if (!isDatabaseConfigured()) return res.status(503).json({ success: false, error: 'Database belum siap.' });
    let conn: any;
    try {
      conn = await getDbPool().getConnection();
      await conn.beginTransaction();
      await ensureOverrideTable(conn);
      const [rows]: any = await conn.execute(
        `SELECT r.*,s.payload_json AS target_payload FROM schedule_override_requests r
         LEFT JOIN schedules s ON s.id=r.schedule_id WHERE r.id=? FOR UPDATE`, [req.params.requestId]
      );
      const row = rows?.[0];
      if (!row || row.status !== 'pending') { await conn.rollback(); return res.status(409).json({ success:false,error:'Permintaan sudah diproses atau tidak ditemukan.' }); }
      const target = jsonValue(row.target_payload);
      const branch = scheduleBranch(target);
      const branchPerms = await readBranchStateUserPerms(clean(actor.id));
      if (String(actor.role).toLowerCase() !== 'super_admin' && (!branch || !branchAllowed(actor, branch, true, branchPerms))) {
        await conn.rollback(); return res.status(403).json({ success:false,error:'Permintaan berada di luar cabang yang diizinkan.' });
      }
      await conn.execute(
        `UPDATE schedule_override_requests SET status=?,approved_by_id=?,approved_by_name=?,approved_by_role=?,approved_at=NOW() WHERE id=? AND status='pending'`,
        [decision, clean(actor.id), clean(actor.full_name || actor.fullName), actorRoleLabel(actor), req.params.requestId]
      );
      await conn.execute(
        `INSERT INTO schedule_override_audit_logs (request_id,action,actor_id,actor_name,actor_role,details) VALUES (?,?,?,?,?,?)`,
        [req.params.requestId, decision, clean(actor.id), clean(actor.full_name || actor.fullName), actorRoleLabel(actor), row.reason]
      );
      await conn.commit();
      return res.json({ success:true,status:decision });
    } catch {
      try { await conn?.rollback?.(); } catch {}
      return res.status(500).json({ success:false,error:'Gagal menyimpan keputusan izin.' });
    } finally { conn?.release?.(); }
  });

  app.post('/api/crew-assignments/:id/claim', opts.requireAuth, async (req: any, res: any) => {
    const actor = requiredActor(req, res);
    if (!actor) return;
    if (req.body?.confirmed !== true) return res.status(400).json({ success: false, error: 'Konfirmasi pengambilan kiriman diperlukan. Muat ulang aplikasi.' });
    const slot: Position = req.body?.slot;
    if (slot !== 'driver' && slot !== 'helper') return res.status(400).json({ success: false, error: 'Pilih Driver atau Helper.' });
    if (!isDatabaseConfigured() && !isPreviewRuntime) return res.status(503).json({ success: false, error: 'Database belum siap.' });
    try {
      const actorBranchStatePerms = await readBranchStateUserPerms(clean(actor.id));
      const { result } = await mutateSchedulesPayload(async (payload, conn) => {
        const trip = payload.schedules.find((s: any) => clean(s?.id) === clean(req.params.id));
        if (!trip) throw Object.assign(new Error('Kiriman tidak ditemukan.'), { status: 404 });
        const branchId = scheduleBranch(trip);
        if (!branchId || !branchAllowed(actor, branchId, true, actorBranchStatePerms)) throw Object.assign(new Error('Cabang kiriman tidak sesuai akses akun.'), { status: 403 });
        if (String(trip.status || 'scheduled') !== 'scheduled') throw Object.assign(new Error('Kiriman sudah berangkat atau selesai.'), { status: 409 });
        if (currentCrewPosition(trip, actor)) throw Object.assign(new Error('Kamu sudah terdaftar pada kiriman ini.'), { status: 409 });
      /* AKK_CREW_LOCK_V71 */
      // Scan the complete locked payload, across branches and dates. A change
      // from Driver to Helper does not release an existing assignment.
      const activeElsewhere = payload.schedules.some((other: any) =>
        other && clean(other.id) !== clean(trip.id) &&
        clean(other.status).toLowerCase() !== 'delivered' &&
        Boolean(currentCrewPosition(other, actor)));
      let approvedOverride = false;
      if (conn) {
        await conn.execute(`CREATE TABLE IF NOT EXISTS schedule_override_requests (
          id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
          schedule_id VARCHAR(128) NOT NULL, crew_id VARCHAR(128) NOT NULL,
          crew_name VARCHAR(190) NOT NULL, crew_role VARCHAR(64) NOT NULL,
          active_schedule_id VARCHAR(128) NULL, reason VARCHAR(500) NOT NULL,
          status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
          approved_by_id VARCHAR(128) NULL, approved_by_name VARCHAR(190) NULL,
          approved_by_role VARCHAR(64) NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          approved_at TIMESTAMP NULL DEFAULT NULL,
          INDEX idx_override_lookup (schedule_id, crew_id, status),
          INDEX idx_override_status (status, created_at),
          INDEX idx_override_crew (crew_id, status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        const [overrideRows]: any = await conn.execute(
          `SELECT id FROM schedule_override_requests WHERE schedule_id=? AND crew_id=? AND status='approved' ORDER BY approved_at DESC LIMIT 1`,
          [clean(trip.id), clean(actor.id)]
        );
        approvedOverride = Boolean(overrideRows?.length);
      }
      if (activeElsewhere && !approvedOverride) throw Object.assign(new Error('Selesaikan kiriman aktif sebelum mengambil kiriman lain.'), { status: 409 });
        const tripDay = tripDayKey(trip);
        if (tripDay && !approvedOverride) {
          const sameDayClaimed = payload.schedules.some((other: any) =>
            other && clean(other.id) !== clean(trip.id) &&
            tripDayKey(other) === tripDay &&
            Boolean(currentCrewPosition(other, actor)));
          if (sameDayClaimed) {
            throw Object.assign(new Error('Sudah memilih kiriman pada hari ini. Reset oleh Super Admin diperlukan untuk mengganti.'), { status: 409 });
          }
        }
        const idKey = slot === 'driver' ? 'crewId' : 'crewHelperId';
        const crewKey = slot === 'driver' ? 'crew' : 'crewHelper';
        const portalIdKey = slot === 'driver' ? 'portalCrewId' : 'portalCrewHelperId';
        const portalCrewKey = slot === 'driver' ? 'portalCrew' : 'portalCrewHelper';
        const assigned = Boolean(getPortalSlotMember(trip, slot));
        if (assigned) throw Object.assign(new Error(`Slot ${slot === 'driver' ? 'Driver' : 'Helper'} sudah diambil.`), { status: 409 });
        const actorId = clean(actor.id);
        const actorName = clean(actor.full_name || actor.fullName);
        if (!actorId || !actorName) throw Object.assign(new Error('Profil akun belum lengkap.'), { status: 403 });
        const crew = {
          id: `crw-${actorId}`, name: actorName, phone: clean(actor.phone),
          role: slot === 'driver' ? 'Driver' : 'Kernet / Helper',
          licenseNumber: '-', licenseType: '-', status: 'available', tripsCompleted: 0, rating: 0,
          branchId
        };
        const now = new Date().toISOString();
        trip[portalIdKey] = crew.id;
        trip[portalCrewKey] = crew;
        trip[idKey] = crew.id;
        trip[crewKey] = crew;
        trip.originBranchId = branchId;
        trip.crewClaimVersion = Number(trip.crewClaimVersion || 0) + 1;
        trip.crewClaimAudit = Array.isArray(trip.crewClaimAudit) ? trip.crewClaimAudit.slice(-29) : [];
        trip.crewClaimAudit.push({ slot, at: now, actorId, actorName });
        trip.updatedAt = now;
        payload.updatedAt = now;
        if (conn) {
          await conn.execute('UPDATE schedules SET crew_id=?,crew_helper_id=?,payload_json=?,updated_at=NOW() WHERE id=?',
            [trip.crewId || null, trip.crewHelperId || null, JSON.stringify(trip), trip.id]);
          await syncDeliveryScheduleRow(conn, trip);
        }
        return { scheduleId: trip.id, slot, crew: { id: crew.id, name: crew.name }, version: trip.crewClaimVersion };
      });
      return res.json({ success: true, ...result });
    } catch (error: any) {
      const status = Number(error?.status) || 503;
      return res.status(status).json({ success: false, error: status === 503 ? 'Gagal mengunci slot kiriman. Coba lagi.' : error.message });
    }
  });

  app.post('/api/crew-assignments/:id/action', opts.requireAuth, async (req: any, res: any) => {
    const actor = requiredActor(req, res);
    if (!actor) return;
    const action = req.body?.action;
    if (action !== 'depart' && action !== 'arrive') return res.status(400).json({ success: false, error: 'Aksi tidak dikenal.' });
    const gps = checkLocation(req.body?.gps);
    if (!gps) return res.status(422).json({ success: false, error: 'GPS aktual diperlukan. Aktifkan izin lokasi.' });
    if (!isDatabaseConfigured() && !isPreviewRuntime) return res.status(503).json({ success: false, error: 'Database belum siap.' });
    try {
      const { result } = await mutateSchedulesPayload(async (payload, conn) => {
        const trip = payload.schedules.find((s: any) => clean(s?.id) === clean(req.params.id));
        if (!trip) throw Object.assign(new Error('Kiriman tidak ditemukan.'), { status: 404 });
        const branchId = scheduleBranch(trip);
        if (!branchId || !branchAllowed(actor, branchId, true)) throw Object.assign(new Error('Akses cabang tidak sesuai.'), { status: 403 });
        const role = currentCrewPosition(trip, actor);
        if (!role) throw Object.assign(new Error('Kamu belum terdaftar di kiriman ini.'), { status: 403 });
        if (!trip.crewId || !trip.crewHelperId) throw Object.assign(new Error('Driver dan Helper harus lengkap.'), { status: 409 });
        const currentStatus = String(trip.status || 'scheduled');
        if (action === 'depart' && currentStatus !== 'scheduled') throw Object.assign(new Error('Kiriman sudah berangkat.'), { status: 409 });
        if (action === 'depart' && (!trip.crewOdometerStart || !trip.crewInspectionDone || !trip.crewWaybillValidated)) {
          throw Object.assign(new Error('Selesaikan KM awal, cek kendaraan, dan validasi SJ dahulu.'), { status: 409 });
        }
        if (action === 'arrive' && currentStatus !== 'in_transit' && currentStatus !== 'picked_up') throw Object.assign(new Error('Kiriman belum berangkat atau sudah selesai.'), { status: 409 });
        const now = new Date().toISOString();
        trip.status = action === 'depart' ? 'in_transit' : 'delivered';
        if (action === 'depart') trip.actualDeparture = now;
        else trip.actualArrival = now;
        trip.crewFieldEvents = (Array.isArray(trip.crewFieldEvents) ? trip.crewFieldEvents : []).slice(-(MAX_REPORT_EVENTS - 1));
        trip.crewFieldEvents.push({ action, actorId: clean(actor.id), actorName: clean(actor.full_name), position: role, gps, at: now });
        trip.updatedAt = now;
        payload.updatedAt = now;
        if (conn) {
          await conn.execute('UPDATE schedules SET status=?,actual_arrival=?,payload_json=?,updated_at=NOW() WHERE id=?',
            [trip.status, trip.actualArrival ? new Date(trip.actualArrival).toISOString().slice(0, 19).replace('T', ' ') : null, JSON.stringify(trip), trip.id]);
          await syncDeliveryScheduleRow(conn, trip);
        }
        return { scheduleId: trip.id, action, status: trip.status, at: now, gpsAccuracy: gps.accuracy, tripSnapshot: JSON.parse(JSON.stringify(trip)) };
      });
      if (opts.upsertDepartureShift && result.tripSnapshot) {
        await opts.upsertDepartureShift({
          trip: result.tripSnapshot,
          action,
          actor,
          now: result.at,
          gps
        }).catch(err => console.warn('[Crew Shift Sync Warning]', err?.message || err));
      }
      const { tripSnapshot: _omitTripSnapshot, ...clientResult } = result;
      return res.json({ success: true, ...clientResult });
    } catch (error: any) {
      const status = Number(error?.status) || 503;
      return res.status(status).json({ success: false, error: status === 503 ? 'Perubahan status gagal disimpan.' : error.message });
    }
  });

  app.post('/api/crew-assignments/:id/task', opts.requireAuth, async (req: any, res: any) => {
    const actor = requiredActor(req, res);
    if (!actor) return;
    const task = clean(req.body?.action);
    if (!['km', 'km_end', 'inspection', 'waybill'].includes(task)) return res.status(400).json({ success: false, error: 'Tugas tidak dikenal.' });
    const gps = checkLocation(req.body?.gps);
    if (!gps) return res.status(422).json({ success: false, error: 'Lokasi GPS aktual wajib diperoleh sebelum menyimpan.' });
    if (!isDatabaseConfigured() && !isPreviewRuntime) return res.status(503).json({ success: false, error: 'Database belum terhubung.' });
    try {
      const { result } = await mutateSchedulesPayload(async (payload, conn) => {
        const trip = payload.schedules.find((s: any) => clean(s?.id) === clean(req.params.id));
        if (!trip) throw Object.assign(new Error('Kiriman tidak ditemukan.'), { status: 404 });
        const branch = scheduleBranch(trip);
        if (!branch || !branchAllowed(actor, branch, true)) throw Object.assign(new Error('Akses cabang ditolak.'), { status: 403 });
        const slot = currentCrewPosition(trip, actor);
        if (!slot) throw Object.assign(new Error('Belum mengambil posisi pada kiriman ini.'), { status: 403 });
        const tripStatusLower = String(trip.status || 'scheduled').toLowerCase();
        const hasArrived =
          tripStatusLower === 'delivered' ||
          tripStatusLower === 'completed' ||
          tripStatusLower === 'returned' ||
          Boolean(trip.actualArrival);
        if (task === 'km_end') {
          if (!hasArrived) {
            throw Object.assign(new Error('KM akhir hanya dapat diisi setelah Driver menekan Tiba di Gudang.'), { status: 409 });
          }
        } else if (tripStatusLower !== 'scheduled') {
          throw Object.assign(new Error('Persiapan hanya bisa dicatat sebelum berangkat.'), { status: 409 });
        }
        const now = new Date().toISOString();
        let normalizedChecklist: any[] | undefined;
        if (task === 'km') {
          if (slot !== 'driver') throw Object.assign(new Error('KM awal hanya tugas Driver.'), { status: 403 });
          const value = Number(req.body.value);
          if (!Number.isFinite(value) || value <= 0 || value > 99999999) throw Object.assign(new Error('KM awal tidak valid.'), { status: 400 });
          if (trip.crewOdometerStart) throw Object.assign(new Error('KM awal sudah tercatat, tidak bisa diubah dari akun kru.'), { status: 409 });
          trip.crewOdometerStart = String(value);
        } else if (task === 'km_end') {
          if (slot !== 'driver') throw Object.assign(new Error('KM akhir hanya tugas Driver.'), { status: 403 });
          const value = Number(req.body.value);
          if (!Number.isFinite(value) || value <= 0 || value > 99999999) throw Object.assign(new Error('KM akhir tidak valid.'), { status: 400 });
          const startVal = Number(trip.crewOdometerStart || 0);
          if (startVal > 0 && value <= startVal) {
            throw Object.assign(new Error(`KM akhir harus lebih besar dari KM awal (${startVal.toLocaleString('id-ID')} km).`), { status: 400 });
          }
          if (trip.crewOdometerEnd) throw Object.assign(new Error('KM akhir sudah tercatat. Hubungi Admin jika perlu koreksi.'), { status: 409 });
          trip.crewOdometerEnd = String(value);
          trip.crewOdometerEndAt = now;
        } else if (task === 'inspection') {
          if (slot !== 'driver') throw Object.assign(new Error('Checklist kendaraan hanya tugas Driver.'), { status: 403 });
          if (!trip.crewOdometerStart) throw Object.assign(new Error('Isi KM awal terlebih dahulu sebelum mengisi checklist kendaraan.'), { status: 409 });
          normalizedChecklist = validateAndNormalizeChecklist(req.body?.checklist);
          trip.crewInspectionChecklist = normalizedChecklist;
          trip.crewInspectionDone = true;
        } else {
          if (slot !== 'helper') throw Object.assign(new Error('Form Keluar & Surat jalan hanya tugas Helper.'), { status: 403 });
          if (req.body?.departureValidation) {
            trip.departureValidation = validateAndNormalizeDepartureForm(req.body.departureValidation, trip, actor, now, gps);
          }
          trip.crewWaybillValidated = true;
        }
        trip.crewFieldEvents = (Array.isArray(trip.crewFieldEvents) ? trip.crewFieldEvents : []).slice(-(MAX_REPORT_EVENTS - 1));
        trip.crewFieldEvents.push({
          action: task, actorId: clean(actor.id), actorName: clean(actor.full_name), position: slot,
          value: task === 'km' ? trip.crewOdometerStart : task === 'km_end' ? trip.crewOdometerEnd : undefined, gps, at: now
        });
        trip.updatedAt = now;
        payload.updatedAt = now;
        if (conn) {
          await conn.execute('UPDATE schedules SET payload_json=?,updated_at=NOW() WHERE id=?', [JSON.stringify(trip), trip.id]);
          await syncDeliveryScheduleRow(conn, trip);
        }
        return {
          task,
          at: now,
          normalizedChecklist,
          tripSnapshot: task === 'inspection' ? JSON.parse(JSON.stringify(trip)) : undefined
        };
      });
      if (task === 'inspection' && opts.syncFleetChecklist && result.tripSnapshot && result.normalizedChecklist) {
        await opts.syncFleetChecklist({
          trip: result.tripSnapshot,
          actor,
          checklist: result.normalizedChecklist,
          odometerKm: Number(result.tripSnapshot.crewOdometerStart || 0),
          now: result.at
        }).catch(err => console.warn('[Crew Checklist Sync Warning]', err?.message || err));
      }
      return res.json({ success: true, task: result.task, at: result.at });
    } catch (e: any) {
      const status = Number(e?.status) || 503;
      return res.status(status).json({ success: false, error: status === 503 ? 'Gagal menyimpan tugas di database.' : e.message });
    }
  });

  app.post('/api/crew-assignments/:id/report', opts.requireAuth, async (req: any, res: any) => {
    const actor = requiredActor(req, res);
    if (!actor) return;
    const { report } = req.body || {};
    if (!report || typeof report !== 'object') return res.status(400).json({ success: false, error: 'Isi laporan tidak valid.' });
    const kind = clean(report.reportType || report.type);
    const note = clean(report.notes || report.note);
    if (!['bbm', 'kendala', 'toko', 'retur', 'form_kirim'].includes(kind) || note.length < 3 || note.length > 1200) {
      return res.status(400).json({ success: false, error: 'Jenis atau keterangan laporan tidak valid.' });
    }
    const fuelLocation = kind === 'bbm' ? (clean(report.fuelLocation) || 'Farly') : undefined;
    const fuelUrgentReason = kind === 'bbm' ? clean(report.fuelUrgentReason) : undefined;
    if (kind === 'bbm') {
      if (!['Farly', 'Gajah Mada', 'SPBU Lain (Urgent)'].includes(fuelLocation || '')) {
        return res.status(400).json({ success: false, error: 'Lokasi SPBU wajib dipilih (Farly, Gajah Mada, atau SPBU Lain Urgent).' });
      }
      if (fuelLocation === 'SPBU Lain (Urgent)' && (!fuelUrgentReason || fuelUrgentReason.length < 3 || fuelUrgentReason.length > 400)) {
        return res.status(422).json({ success: false, error: 'Alasan pengisian SPBU Lain (Urgent) wajib diisi minimal 3 huruf.' });
      }
    }
    const customerOutletName = clean(report.customerOutletName).slice(0, 140);
    const invoiceNumber = clean(report.invoiceNumber).slice(0, 80);
    const issueItemName = clean(report.issueItemName).slice(0, 160);
    const issueQty = clean(report.issueQty).slice(0, 60);
    const kendalaSubType = clean(report.kendalaSubType);
    if (kind === 'toko' && customerOutletName.length < 2) {
      return res.status(422).json({ success: false, error: 'Nama pelanggan / toko wajib diisi pada Absen Toko.' });
    }
    if (kind === 'retur' && (!customerOutletName || !issueItemName)) {
      return res.status(422).json({ success: false, error: 'Nama pelanggan dan nama item barang retur wajib diisi.' });
    }
    const gps = checkLocation({ latitude: report.gpsLatitude, longitude: report.gpsLongitude, accuracy: report.gpsAccuracy });
    if (!gps) return res.status(422).json({ success: false, error: 'GPS aktual wajib tersedia.' });
    const rawPhotoUrls = Array.isArray(report.photoUrls) ? report.photoUrls : [];
    const validatedPhotoUrls: string[] = [];
    for (const candidate of rawPhotoUrls.slice(0, 6)) {
      if (typeof candidate !== 'string' || candidate.length < 80 || candidate.length > 3_500_000 || !/^data:image\/(jpeg|png|webp);base64,/i.test(candidate)) {
        return res.status(422).json({ success: false, error: 'Salah satu foto unggahan tidak valid atau terlalu besar.' });
      }
      validatedPhotoUrls.push(candidate);
    }
    const photo = typeof report.photoUrl === 'string' ? report.photoUrl : '';
    const capture = { photo, source: report.photoSource, capturedAt: report.photoCapturedAt, gpsCapturedAt: report.gpsCapturedAt,
      gps: { latitude: report.gpsLatitude, longitude: report.gpsLongitude, accuracy: report.gpsAccuracy } };
    if (kind !== 'form_kirim' || photo) {
      const evidenceError = validateCameraEvidence(capture);
      if (evidenceError) return res.status(422).json({ success: false, error: evidenceError });
    }
    if (photo && (photo.length > 3_500_000 || !/^data:image\/(jpeg|png|webp);base64,/i.test(photo))) {
      return res.status(413).json({ success: false, error: 'Foto terlalu besar atau format tidak didukung.' });
    }
    const finalPhotoUrls = validatedPhotoUrls.length > 0 ? validatedPhotoUrls : (photo ? [photo] : []);
    if (!isDatabaseConfigured() && !isPreviewRuntime) return res.status(503).json({ success: false, error: 'Database belum terhubung.' });
    try {
      const payload = await readSchedulesPayload();
      const trip = (Array.isArray(payload?.schedules) ? payload.schedules : []).find((s: any) => clean(s?.id) === clean(req.params.id));
      if (!trip) return res.status(404).json({ success: false, error: 'Kiriman tidak ditemukan.' });
      const branch = scheduleBranch(trip);
      if (!branch || !branchAllowed(actor, branch, true)) return res.status(403).json({ success: false, error: 'Cabang tidak sesuai akun.' });
      const position = currentCrewPosition(trip, actor);
      if (!position) return res.status(403).json({ success: false, error: 'Belum mengambil posisi pada kiriman.' });
      if (position === 'driver' && ['toko', 'retur', 'form_kirim'].includes(kind) || position === 'helper' && kind === 'bbm') {
        return res.status(403).json({ success: false, error: 'Laporan bukan tugas posisi ini.' });
      }
      const fleetResolved = opts.resolveFleetInfo
        ? await opts.resolveFleetInfo(trip).catch(() => null)
        : null;
      const canonicalPlate = fleetResolved?.plateNumber || trip.fleet?.plateNumber || trip.armada || '-';
      const areaName = trip.areaName || trip.store?.storeName || '-';
      const timestamp = new Date().toISOString();
      const dateStr = new Date(timestamp).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
      const timeWib = new Date(timestamp).toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
        hour12: false
      }).replace('.', ':') + ' WIB';
      const categoryMap: Record<string, string> = {
        bbm: 'isi_bbm',
        kendala: 'kendala_jalan',
        toko: 'istirahat',
        retur: 'retur',
        form_kirim: 'akhir_kiriman'
      };
      const reportNotes =
        kind === 'bbm' && fuelLocation === 'SPBU Lain (Urgent)' && fuelUrgentReason
          ? `[SPBU Lain (Urgent): ${fuelUrgentReason}] ${note}`
          : kind === 'toko' && customerOutletName && !note.includes('[ABSEN KIRIMAN PELANGGAN:')
          ? `[ABSEN KIRIMAN PELANGGAN: ${customerOutletName}] ${note}`
          : note;
      const isAntriQueue = kind === 'kendala' && (kendalaSubType === 'antri_customer' || /antri/i.test(note));
      const bbmResolution =
        kind === 'bbm'
          ? resolveServerFuelStationGps({
              fuelLocation,
              areaName,
              notes: reportNotes,
              rawLat: report.rawLatitude ?? gps.latitude,
              rawLng: report.rawLongitude ?? gps.longitude,
              rawGmapsUrl: report.googleMapsUrl || report.gmapsUrl
            })
          : null;
      const finalLat = bbmResolution?.latitude ?? gps.latitude;
      const finalLng = bbmResolution?.longitude ?? gps.longitude;
      const finalMapsUrl =
        bbmResolution?.googleMapsUrl || `https://www.google.com/maps?q=${finalLat.toFixed(7)},${finalLng.toFixed(7)}`;

      const row = {
        id: `crew-v65-${crypto.randomUUID()}`,
        scheduleId: trip.id,
        deliveryId: trip.id,
        trackingNumber: trip.trackingNumber,
        branchId: branch,
        cabangId: branch,
        fleetId: fleetResolved?.fleetId || trip.fleetId || trip.fleet?.id || undefined,
        fleetInitialCode: fleetResolved?.initialCode || trip.fleet?.initialCode || trip.armada || undefined,
        scheduledPlateNumber: canonicalPlate !== '-' ? canonicalPlate : undefined,
        scheduledFleetInitialCode: fleetResolved?.initialCode || trip.fleet?.initialCode || trip.armada || undefined,
        fleetSyncStatus: 'synced',
        reportType: kind,
        type: kind,
        category: categoryMap[kind] || 'kendala_jalan',
        userRole: position === 'driver' ? 'Driver' : 'Helper',
        driverId: clean(trip.crew?.id || actor.id),
        driverName: trip.crew?.name || clean(actor.full_name) || '-',
        helperName: trip.crewHelper?.name || '-',
        reportedByName: clean(actor.full_name) || undefined,
        userId: clean(actor.id),
        actorName: clean(actor.full_name),
        plateNumber: canonicalPlate,
        area: areaName,
        areaName,
        ...(kind === 'bbm' ? { fuelLocation, ...(fuelUrgentReason ? { fuelUrgentReason } : {}) } : {}),
        ...(customerOutletName ? { customerOutletName } : {}),
        ...(invoiceNumber ? { invoiceNumber } : {}),
        ...(issueItemName ? { issueItemName } : {}),
        ...(issueQty ? { issueQty } : {}),
        ...(isAntriQueue
          ? {
              customerQueueStatus: 'sedang_mengantri',
              customerQueueStartIso: timestamp,
              customerQueueStartFormatted: timeWib
            }
          : {}),
        notes: reportNotes,
        note: reportNotes,
        photoUrl: photo || finalPhotoUrls[0] || '',
        photoUrls: finalPhotoUrls,
        photoSource: photo ? 'camera' : 'manifest_no_photo',
        photoCapturedAt: capture.capturedAt || timestamp,
        gpsCapturedAt: capture.gpsCapturedAt || timestamp,
        gpsLatitude: finalLat,
        gpsLongitude: finalLng,
        gpsAccuracy: gps.accuracy,
        gpsAccuracyMeters: gps.accuracy,
        latitude: finalLat,
        longitude: finalLng,
        ...(bbmResolution?.rawLatitude !== undefined ? { rawLatitude: bbmResolution.rawLatitude } : {}),
        ...(bbmResolution?.rawLongitude !== undefined ? { rawLongitude: bbmResolution.rawLongitude } : {}),
        googleMapsUrl: finalMapsUrl,
        gmapsUrl: finalMapsUrl,
        ...(bbmResolution?.gpsStatus ? { gpsStatus: bbmResolution.gpsStatus } : {}),
        ...(bbmResolution?.distanceFromStationMeters !== undefined
          ? { distanceFromStationMeters: bbmResolution.distanceFromStationMeters }
          : {}),
        ...(report.exifGps && typeof report.exifGps === 'object' ? { exifGps: report.exifGps } : {}),
        date: dateStr,
        timestamp,
        status: kind === 'kendala' || kind === 'retur' ? 'pending' : 'verified',
        isReadByCrew: false,
        is_read_by_crew: false,
        driverAcknowledged: false,
        source: 'crew_v65'
      };
      await opts.saveReport(row);
      const { photoUrl: _omitPhoto, photoUrls: _omitPhotos, ...rowMeta } = row;
      return res.json({
        success: true,
        reportId: row.id,
        report: { ...rowMeta, hasPhoto: finalPhotoUrls.length > 0 }
      });
    } catch (error: any) { return res.status(503).json({ success: false, error: 'Laporan gagal disimpan.' }); }
  });

  // Super Admin-only endpoint: resets a claimed/in-progress/delivered portal assignment back to 'scheduled'
  app.post('/api/crew-assignments/:id/reset', opts.requireAuth, async (req: any, res: any) => {
    const actor = req.authUser;
    if (!actor || actor.role !== 'super_admin' || actor.status !== 'approved') {
      return res.status(403).json({ success: false, error: 'Hanya Super Admin yang dapat mereset kiriman.' });
    }
    if (!isDatabaseConfigured() && !isPreviewRuntime) return res.status(503).json({ success: false, error: 'Database belum siap.' });
    try {
      const { result } = await mutateSchedulesPayload(async (payload, conn) => {
        const trip = payload.schedules.find((s: any) => clean(s?.id) === clean(req.params.id));
        if (!trip) throw Object.assign(new Error('Kiriman tidak ditemukan.'), { status: 404 });
        const now = new Date().toISOString();
        trip.crewId = '';
        delete trip.crew;
        delete trip.crewHelperId;
        delete trip.crewHelper;
        delete trip.portalCrewId;
        delete trip.portalCrew;
        delete trip.portalCrewHelperId;
        delete trip.portalCrewHelper;
        delete trip.crewHelper2Id;
        delete trip.crewHelper2;
        delete trip.backupCrewName;
        delete trip.backupPosition;
        delete trip.backupTargetName;
        trip.status = 'scheduled';
        delete trip.actualDeparture;
        delete trip.actualArrival;
        delete trip.crewOdometerStart;
        delete trip.crewOdometerEnd;
        delete trip.crewOdometerEndAt;
        delete trip.crewInspectionDone;
        delete trip.crewInspectionChecklist;
        delete trip.crewWaybillValidated;
        delete trip.departureValidation;
        trip.crewFieldEvents = [];
        trip.crewClaimAudit = [];
        trip.crewClaimVersion = Number(trip.crewClaimVersion || 0) + 1;
        delete trip.gateOutAt;
        delete trip.gateOutTimestamp;
        delete trip.securityVerifiedAt;
        delete trip.securityVerifiedBy;
        delete trip.podPhotoUrl;
        delete trip.podReceiverName;
        delete trip.podConditionNote;
        delete trip.podPhotoTimestamp;
        trip.isChecklistBypassed = false;
        delete trip.checklistBypassedBy;
        delete trip.checklistBypassedAt;
        trip.updatedAt = now;
        payload.updatedAt = now;
        if (conn) {
          await conn.execute(
            'UPDATE schedules SET status=?,crew_id=NULL,crew_helper_id=NULL,crew_helper2_id=NULL,actual_arrival=NULL,payload_json=?,updated_at=NOW() WHERE id=?',
            ['scheduled', JSON.stringify(trip), trip.id]
          );
          await syncDeliveryScheduleRow(conn, trip);
        }
        return { scheduleId: trip.id, status: 'scheduled' };
      });
      return res.json({ success: true, ...result });
    } catch (error: any) {
      const status = Number(error?.status) || 503;
      return res.status(status).json({ success: false, error: status === 503 ? 'Gagal mereset kiriman.' : error.message });
    }
  });
}
