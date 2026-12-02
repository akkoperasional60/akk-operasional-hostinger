import {
  DriverVehicleChecklist,
  VehicleChecklistItem,
  OverallChecklistStatus
} from '../types';
import { getLocalDateStr } from './driverReportService';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { shouldIsolateLogisticsStartup } from '../utils/navigationRoutes';

const STORAGE_KEY = 'akk_driver_vehicle_checklists_v4';

export const STANDARD_CHECKLIST_ITEMS: Omit<VehicleChecklistItem, 'id' | 'status' | 'note' | 'photoUrl'>[] = [
  // 1. Oli Mesin
  {
    category: 'mesin_fluida',
    categoryLabel: 'Mesin & Cairan Fluida',
    name: 'Oli Mesin',
    description: 'Periksa volume dan kondisi warna oli mesin pada dipstick berada di batas aman'
  },
  // 2. Air Radiator
  {
    category: 'mesin_fluida',
    categoryLabel: 'Mesin & Cairan Fluida',
    name: 'Air Radiator',
    description: 'Periksa level air radiator (coolant) pada tabung reservoir dan pastikan tutup rapat'
  },
  // 3. Foto Oli Mesin & Air Radiator
  {
    category: 'mesin_fluida',
    categoryLabel: 'Mesin & Cairan Fluida',
    name: 'Foto Oli Mesin & Air Radiator',
    description: 'Ambil foto bukti fisik pengecekan oli mesin dan air radiator armada'
  },
  // 4. Air Accu
  {
    category: 'lampu_listrik',
    categoryLabel: 'Kelistrikan & Accu',
    name: 'Air Accu',
    description: 'Periksa batas level cairan air accu (aki) berada di antara garis Upper dan Lower'
  },
  // 5. Rem Mobil & Minyak Rem
  {
    category: 'rem_roda',
    categoryLabel: 'Rem & Roda',
    name: 'Rem Mobil & Minyak Rem',
    description: 'Periksa fungsi pijakan rem mobil pakem serta level minyak rem pada tabung master'
  },
  // 6. Foto Minyak Rem
  {
    category: 'rem_roda',
    categoryLabel: 'Rem & Roda',
    name: 'Foto Minyak Rem',
    description: 'Ambil foto bukti fisik level tabung minyak rem armada'
  },
  // 7. Kebersihan Kabin
  {
    category: 'fisik_dokumen',
    categoryLabel: 'Kabin & Inventaris',
    name: 'Kebersihan Kabin',
    description: 'Pastikan ruang kabin pengemudi bersih, rapi, dan bebas dari sampah/kotoran'
  },
  // 8. Inventaris Mobil
  {
    category: 'fisik_dokumen',
    categoryLabel: 'Kabin & Inventaris',
    name: 'Inventaris Mobil',
    description: 'Periksa kelengkapan inventaris wajib mobil (dongkrak, kunci roda, dokumen jalan)'
  },
  // 9. Ban Cadangan
  {
    category: 'rem_roda',
    categoryLabel: 'Rem & Roda',
    name: 'Ban Cadangan',
    description: 'Pastikan ban cadangan terpasang kuat dan memiliki tekanan angin siap pakai'
  }
];

const LEGACY_NAME_ALIASES: Record<string, string> = {
  'oli mesin & indikator dipstick': 'oli mesin',
  'air radiator (coolant) & reservoir': 'air radiator',
  'baterai / aki & indikator dashboard': 'air accu',
  'minyak rem & minyak kopling': 'rem mobil & minyak rem',
  'ban serep & tekanan udara': 'ban cadangan'
};

class DriverChecklistService {
  private memoryChecklists: DriverVehicleChecklist[] | null = null;
  private inFlightSyncMap = new Map<string, Promise<DriverVehicleChecklist[]>>();
  private inFlightPhotoMap = new Map<string, Promise<Record<string, string>>>();
  private lastSyncAt: number = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(STORAGE_KEY);
          localStorage.removeItem('akk_driver_vehicle_checklists_v3');
        }
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem(STORAGE_KEY);
          sessionStorage.removeItem('akk_driver_vehicle_checklists_v3');
        }
      } catch {}
      if (!shouldIsolateLogisticsStartup()) {
        setTimeout(() => {
          void this.syncFromServer();
        }, 150);
      }
    }
  }

  private getAuthHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const token =
        localStorage.getItem('akk_session_token') ||
        localStorage.getItem('session_token') ||
        sessionStorage.getItem('akk_session_token') ||
        '';
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
        headers['x-akk-session-token'] = token;
      }
    } catch {}
    return headers;
  }

  public syncItemsWithStandard(existingItems?: VehicleChecklistItem[]): VehicleChecklistItem[] {
    const existingMap = new Map<string, VehicleChecklistItem>();
    if (Array.isArray(existingItems)) {
      existingItems.forEach(item => {
        const lower = item.name.toLowerCase().trim();
        existingMap.set(lower, item);
        const mappedAlias = LEGACY_NAME_ALIASES[lower];
        if (mappedAlias && !existingMap.has(mappedAlias)) {
          existingMap.set(mappedAlias, item);
        }
      });
    }
    return STANDARD_CHECKLIST_ITEMS.map((std, idx) => {
      const matched = existingMap.get(std.name.toLowerCase());
      return {
        id: matched?.id || `item-${Date.now()}-${idx + 1}`,
        ...std,
        status: matched?.status || 'ok',
        note: matched?.note || '',
        photoUrl: matched?.photoUrl,
        hasPhoto: Boolean(matched?.hasPhoto || matched?.photoUrl)
      };
    });
  }

  private normalizeChecklist(chk: DriverVehicleChecklist): DriverVehicleChecklist {
    const syncedItems = this.syncItemsWithStandard(chk.items);
    const { overallStatus, passedCount, issueCount } = this.calculateStatus(syncedItems);
    const anyItemHasPhoto = syncedItems.some(i => Boolean(i.photoUrl || i.hasPhoto));
    return {
      ...chk,
      items: syncedItems,
      overallStatus,
      passedCount,
      issueCount,
      hasPhoto: Boolean(chk.hasPhoto || chk.has_photo || chk.photoEvidenceUrl || anyItemHasPhoto)
    };
  }

  private loadAllChecklists(): DriverVehicleChecklist[] {
    if (this.memoryChecklists !== null) {
      return this.memoryChecklists;
    }
    this.memoryChecklists = [];
    return this.memoryChecklists;
  }

  public async syncFromServer(
    forceOrOpts: boolean | { force?: boolean; date?: string; branchId?: string } = false
  ): Promise<DriverVehicleChecklist[]> {
    if (typeof window === 'undefined') {
      return this.loadAllChecklists();
    }
    const opts = typeof forceOrOpts === 'boolean' ? { force: forceOrOpts } : (forceOrOpts || {});
    const force = Boolean(opts.force);
    const params = new URLSearchParams();
    if (opts.date) params.set('date', opts.date);
    if (opts.branchId && opts.branchId !== 'ALL') params.set('branchId', opts.branchId);
    const qs = params.toString();
    const requestUrl = qs ? `/api/fleet-checklists?${qs}` : '/api/fleet-checklists';

    const existingPromise = this.inFlightSyncMap.get(requestUrl);
    if (existingPromise) {
      return existingPromise;
    }

    const nowMs = Date.now();
    if (!force && !qs && this.lastSyncAt > 0 && nowMs - this.lastSyncAt < 8000) {
      return this.loadAllChecklists();
    }
    if (!qs) {
      this.lastSyncAt = nowMs;
    }

    const run = (async () => {
      try {
        const res = await fetchWithTimeout(requestUrl, {
          method: 'GET',
          credentials: 'same-origin',
          headers: this.getAuthHeaders(),
          timeoutMs: 8000
        });
        if (!res.ok) {
          return this.loadAllChecklists();
        }
        const data = await res.json();
        const rawServerList = Array.isArray(data?.checklists)
          ? data.checklists
          : Array.isArray(data?.data)
          ? data.data
          : [];
        const serverList: DriverVehicleChecklist[] = rawServerList;
        const localList = this.loadAllChecklists();
        const localMap = new Map<string, DriverVehicleChecklist>();
        localList.forEach(c => {
          if (c?.id) localMap.set(String(c.id), c);
        });

        const mergedMap = new Map<string, DriverVehicleChecklist>();
        serverList.forEach(chk => {
          if (chk && chk.id && !String(chk.id).startsWith('CHK-INIT-')) {
            const existing = localMap.get(String(chk.id));
            // Preserve already-loaded in-memory photos if list endpoint stripped them
            const hydratedItems = (Array.isArray(chk.items) ? chk.items : []).map(it => {
              const exItem = existing?.items?.find(ei => ei.id === it.id || ei.name === it.name);
              return {
                ...it,
                photoUrl: it.photoUrl || (it.hasPhoto ? exItem?.photoUrl : undefined),
                hasPhoto: Boolean(it.hasPhoto || it.photoUrl || exItem?.photoUrl)
              };
            });
            mergedMap.set(
              String(chk.id),
              this.normalizeChecklist({
                ...chk,
                items: hydratedItems,
                hasPhoto: Boolean(chk.hasPhoto || chk.has_photo || existing?.hasPhoto),
                synced: true
              })
            );
          }
        });

        const unsyncedLocal: DriverVehicleChecklist[] = [];
        localList.forEach(chk => {
          if (chk && chk.id && !String(chk.id).startsWith('CHK-INIT-')) {
            if (!mergedMap.has(String(chk.id))) {
              mergedMap.set(String(chk.id), this.normalizeChecklist(chk));
              if (!chk.synced) {
                unsyncedLocal.push(chk);
              }
            }
          }
        });

        if (!qs) {
          for (const localChk of unsyncedLocal.slice(0, 10)) {
            try {
              await fetchWithTimeout('/api/fleet-checklists', {
                method: 'POST',
                credentials: 'same-origin',
                headers: this.getAuthHeaders(),
                timeoutMs: 10000,
                body: JSON.stringify({ checklist: { ...localChk, synced: true } })
              });
            } catch {}
          }
        }

        const merged = Array.from(mergedMap.values()).sort(
          (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
        );
        const prevSig = JSON.stringify(localList.map(c => `${c.id}:${c.overallStatus}:${c.passedCount}:${c.issueCount}:${c.hasPhoto ? 1 : 0}`));
        const nextSig = JSON.stringify(merged.map(c => `${c.id}:${c.overallStatus}:${c.passedCount}:${c.issueCount}:${c.hasPhoto ? 1 : 0}`));
        this.persistLocal(merged);
        if (prevSig !== nextSig) {
          window.dispatchEvent(new CustomEvent('driver-checklist-updated'));
        }
        return merged;
      } catch {
        return this.loadAllChecklists();
      } finally {
        this.inFlightSyncMap.delete(requestUrl);
      }
    })();

    this.inFlightSyncMap.set(requestUrl, run);
    return run;
  }

  public async fetchChecklistPhotos(id: string): Promise<Record<string, string>> {
    const cleanId = String(id || '').trim();
    if (!cleanId) return {};

    const existingPromise = this.inFlightPhotoMap.get(cleanId);
    if (existingPromise) return existingPromise;

    const run = (async () => {
      try {
        const res = await fetchWithTimeout(`/api/fleet-checklists/${encodeURIComponent(cleanId)}/photo`, {
          method: 'GET',
          credentials: 'same-origin',
          headers: this.getAuthHeaders(),
          timeoutMs: 8000
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || json?.success === false) {
          throw new Error(json?.error || `Gagal memuat foto checklist (${res.status})`);
        }
        const photosByItemId: Record<string, string> =
          json?.photosByItemId && typeof json.photosByItemId === 'object' ? json.photosByItemId : {};

        const current = this.loadAllChecklists();
        const idx = current.findIndex(c => c.id === cleanId);
        if (idx >= 0) {
          const updated = [...current];
          const target = updated[idx];
          const nextItems = target.items.map(it => {
            const matchedPhoto =
              photosByItemId[it.id] ||
              (Array.isArray(json.items)
                ? json.items.find((si: any) => si && (si.id === it.id || si.name === it.name))?.photoUrl
                : undefined);
            return matchedPhoto ? { ...it, photoUrl: matchedPhoto, hasPhoto: true } : it;
          });
          updated[idx] = { ...target, items: nextItems, hasPhoto: Object.keys(photosByItemId).length > 0 || target.hasPhoto };
          this.persistLocal(updated);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('driver-checklist-updated', { detail: updated[idx] }));
          }
        }
        return photosByItemId;
      } finally {
        this.inFlightPhotoMap.delete(cleanId);
      }
    })();

    this.inFlightPhotoMap.set(cleanId, run);
    return run;
  }

  private persistLocal(list: DriverVehicleChecklist[]): void {
    this.memoryChecklists = list.slice(0, 100);
  }

  public getChecklists(driverId?: string, fleetId?: string): DriverVehicleChecklist[] {
    let list = [...this.loadAllChecklists()];
    if (driverId) {
      const lowerDriver = driverId.toLowerCase();
      list = list.filter(c => c.driverId === driverId || c.driverName.toLowerCase().includes(lowerDriver));
    }
    if (fleetId) {
      list = list.filter(c => c.fleetId === fleetId || c.plateNumber === fleetId);
    }
    return list;
  }

  public getLatestChecklistForDriver(driverId: string): DriverVehicleChecklist | null {
    const all = this.getChecklists(driverId);
    return all.length > 0 ? all[0] : null;
  }

  public async saveChecklistAsync(checklist: DriverVehicleChecklist): Promise<DriverVehicleChecklist> {
    const normalizedChecklist = this.normalizeChecklist({
      ...checklist,
      synced: true,
      createdAt: checklist.createdAt || new Date().toISOString()
    });
    const prevList = [...this.loadAllChecklists()];
    const all = [...prevList];
    const existingIdx = all.findIndex(c => c.id === normalizedChecklist.id);
    if (existingIdx >= 0) {
      all[existingIdx] = normalizedChecklist;
    } else {
      all.unshift(normalizedChecklist);
    }
    this.persistLocal(all);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('driver-checklist-updated'));
    }

    const hasPhoto = normalizedChecklist.items.some(it => Boolean(it.photoUrl));
    try {
      const res = await fetchWithTimeout('/api/fleet-checklists', {
        method: 'POST',
        credentials: 'same-origin',
        headers: this.getAuthHeaders(),
        timeoutMs: hasPhoto ? 10000 : 8000,
        body: JSON.stringify({ checklist: normalizedChecklist })
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || `Gagal menyimpan checklist armada ke server (${res.status})`);
      }
      return normalizedChecklist;
    } catch (err) {
      // Rollback optimistic change on failure so UI reflects database truth
      this.persistLocal(prevList);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('driver-checklist-updated'));
      }
      throw err;
    }
  }

  public saveChecklist(checklist: DriverVehicleChecklist): boolean {
    try {
      void this.saveChecklistAsync(checklist).catch(err =>
        console.warn('[DriverChecklistService] Sync to server failed:', err)
      );
      return true;
    } catch (err) {
      console.error('Failed to save checklist:', err);
      return false;
    }
  }

  public createNewChecklistTemplate(
    driverId: string,
    driverName: string,
    fleetId: string,
    plateNumber: string,
    vehicleType: string,
    odometerKm: number = 0,
    fuelPercent: number = 80
  ): DriverVehicleChecklist {
    const now = new Date();
    const dateStr = getLocalDateStr(now);
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const items: VehicleChecklistItem[] = STANDARD_CHECKLIST_ITEMS.map((item, idx) => ({
      id: `item-${Date.now()}-${idx + 1}`,
      ...item,
      status: 'ok',
      note: ''
    }));

    return {
      id: `CHK-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
      driverId,
      driverName,
      fleetId,
      plateNumber,
      vehicleType,
      date: dateStr,
      time: timeStr,
      odometerKm,
      fuelLevelPercent: fuelPercent,
      inspectionType: 'pre_trip',
      overallStatus: 'passed',
      passedCount: items.length,
      issueCount: 0,
      items,
      notes: '',
      driverSignature: `${driverName} (Checklist Diverifikasi)`,
      checkerName: 'Petugas Checker DC PT AKK',
      checkerSigned: true,
      synced: false,
      createdAt: now.toISOString()
    };
  }

  public calculateStatus(items: VehicleChecklistItem[]): {
    overallStatus: OverallChecklistStatus;
    passedCount: number;
    issueCount: number;
  } {
    const passedCount = items.filter(i => i.status === 'ok').length;
    const issueCount = items.filter(i => i.status === 'issue').length;

    let overallStatus: OverallChecklistStatus = 'passed';
    if (issueCount > 0 && issueCount <= 2) {
      overallStatus = 'warning';
    } else if (issueCount > 2) {
      overallStatus = 'failed';
    }

    return { overallStatus, passedCount, issueCount };
  }

  public async deleteChecklistAsync(id: string): Promise<boolean> {
    const cleanId = String(id || '').trim();
    if (!cleanId) return false;
    try {
      const res = await fetchWithTimeout(`/api/fleet-checklists/${encodeURIComponent(cleanId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: this.getAuthHeaders(),
        timeoutMs: 8000
      });
      if (!res.ok) {
        return false;
      }
      const list = this.loadAllChecklists();
      this.memoryChecklists = list.filter(c => c.id !== cleanId);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('driver-checklist-updated'));
      }
      return true;
    } catch {
      return false;
    }
  }

  public deleteChecklist(id: string): boolean {
    const cleanId = String(id || '').trim();
    if (!cleanId) return false;
    try {
      const list = this.loadAllChecklists();
      const filtered = list.filter(c => c.id !== cleanId);
      this.memoryChecklists = filtered;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('driver-checklist-updated'));
        void fetch(`/api/fleet-checklists/${encodeURIComponent(cleanId)}`, {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: this.getAuthHeaders()
        }).catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }
}

export const driverChecklistService = new DriverChecklistService();
