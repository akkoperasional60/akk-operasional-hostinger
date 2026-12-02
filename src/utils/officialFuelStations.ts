export interface OfficialFuelStation {
  key: 'farly' | 'gajah_mada';
  choiceLabel: 'Farly' | 'Gajah Mada';
  stationName: string;
  latitude: number;
  longitude: number;
  googleMapsUrl: string;
  geofenceRadiusMeters: number;
  keywords: string[];
}

export const OFFICIAL_SPBU_GEOFENCE_METERS = 250;

export const OFFICIAL_FUEL_STATIONS: Record<'farly' | 'gajah_mada', OfficialFuelStation> = {
  farly: {
    key: 'farly',
    choiceLabel: 'Farly',
    stationName: 'SPBU Farly (Kalipuro / Banyuwangi)',
    latitude: -8.1794680,
    longitude: 114.3775310,
    googleMapsUrl: 'https://maps.app.goo.gl/sdptwuGu3Gyp4toM8',
    geofenceRadiusMeters: OFFICIAL_SPBU_GEOFENCE_METERS,
    keywords: ['farly']
  },
  gajah_mada: {
    key: 'gajah_mada',
    choiceLabel: 'Gajah Mada',
    stationName: 'SPBU Gajah Mada (Banyuwangi)',
    latitude: -8.2216230,
    longitude: 114.3619850,
    googleMapsUrl: 'https://maps.app.goo.gl/AaJ2KZef8w8N4QvD7',
    geofenceRadiusMeters: OFFICIAL_SPBU_GEOFENCE_METERS,
    keywords: ['gajah mada', 'gajahmada']
  }
};

export const OFFICIAL_FUEL_STATION_LIST: OfficialFuelStation[] = [
  OFFICIAL_FUEL_STATIONS.farly,
  OFFICIAL_FUEL_STATIONS.gajah_mada
];

export function sanitizeSafeMapsUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function detectOfficialStationByName(name?: string | null): OfficialFuelStation | null {
  const lower = String(name || '').toLowerCase().trim();
  if (!lower) return null;
  if (lower.includes('spbu lain') || lower.includes('urgent')) return null;
  for (const station of OFFICIAL_FUEL_STATION_LIST) {
    if (station.keywords.some(kw => lower.includes(kw))) {
      return station;
    }
  }
  return null;
}

export function findNearestOfficialStationWithinRadius(
  lat: number,
  lng: number,
  radiusMeters: number = OFFICIAL_SPBU_GEOFENCE_METERS
): { station: OfficialFuelStation; distanceMeters: number } | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best: { station: OfficialFuelStation; distanceMeters: number } | null = null;
  for (const station of OFFICIAL_FUEL_STATION_LIST) {
    const dist = calculateDistanceMeters(lat, lng, station.latitude, station.longitude);
    if (dist <= radiusMeters && (!best || dist < best.distanceMeters)) {
      best = { station, distanceMeters: dist };
    }
  }
  return best;
}

export interface FuelStationGpsResolution {
  latitude: number | undefined;
  longitude: number | undefined;
  rawLatitude: number | undefined;
  rawLongitude: number | undefined;
  googleMapsUrl: string | undefined;
  officialStationUrl: string | undefined;
  stationKey: 'farly' | 'gajah_mada' | undefined;
  stationName: string | undefined;
  distanceFromStationMeters: number | undefined;
  isWithinGeofence: boolean;
  gpsStatus: string | undefined;
}

const isValidCoordPair = (lat?: number | null, lng?: number | null): boolean =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001);

export function resolveFuelStationGps(params: {
  fuelLocation?: string | null;
  gasStation?: string | null;
  areaName?: string | null;
  rawLat?: number | null;
  rawLng?: number | null;
  rawGmapsUrl?: string | null;
}): FuelStationGpsResolution {
  const hasRaw = isValidCoordPair(params.rawLat, params.rawLng);
  const rawLat = hasRaw ? Number(params.rawLat) : undefined;
  const rawLng = hasRaw ? Number(params.rawLng) : undefined;

  const selectedStation =
    detectOfficialStationByName(params.fuelLocation) ||
    detectOfficialStationByName(params.gasStation) ||
    detectOfficialStationByName(params.areaName);

  const nearbyStation =
    !selectedStation && rawLat !== undefined && rawLng !== undefined
      ? findNearestOfficialStationWithinRadius(rawLat, rawLng, OFFICIAL_SPBU_GEOFENCE_METERS)
      : null;

  const targetStation = selectedStation || nearbyStation?.station || null;

  if (targetStation) {
    if (rawLat !== undefined && rawLng !== undefined) {
      const dist = calculateDistanceMeters(
        rawLat,
        rawLng,
        targetStation.latitude,
        targetStation.longitude
      );
      if (dist <= OFFICIAL_SPBU_GEOFENCE_METERS) {
        return {
          latitude: targetStation.latitude,
          longitude: targetStation.longitude,
          rawLatitude: rawLat,
          rawLongitude: rawLng,
          googleMapsUrl: targetStation.googleMapsUrl,
          officialStationUrl: targetStation.googleMapsUrl,
          stationKey: targetStation.key,
          stationName: targetStation.stationName,
          distanceFromStationMeters: dist,
          isWithinGeofence: true,
          gpsStatus: 'Sesuai Titik SPBU'
        };
      }
      return {
        latitude: rawLat,
        longitude: rawLng,
        rawLatitude: rawLat,
        rawLongitude: rawLng,
        googleMapsUrl: `https://www.google.com/maps?q=${rawLat.toFixed(7)},${rawLng.toFixed(7)}`,
        officialStationUrl: targetStation.googleMapsUrl,
        stationKey: targetStation.key,
        stationName: targetStation.stationName,
        distanceFromStationMeters: dist,
        isWithinGeofence: false,
        gpsStatus: `Selisih ${dist}m dari SPBU`
      };
    }

    // Tidak ada raw GPS terpisah -> snap langsung ke titik resmi SPBU
    return {
      latitude: targetStation.latitude,
      longitude: targetStation.longitude,
      rawLatitude: undefined,
      rawLongitude: undefined,
      googleMapsUrl: targetStation.googleMapsUrl,
      officialStationUrl: targetStation.googleMapsUrl,
      stationKey: targetStation.key,
      stationName: targetStation.stationName,
      distanceFromStationMeters: 0,
      isWithinGeofence: true,
      gpsStatus: 'Sesuai Titik SPBU'
    };
  }

  const fallbackUrl =
    rawLat !== undefined && rawLng !== undefined
      ? `https://www.google.com/maps?q=${rawLat.toFixed(7)},${rawLng.toFixed(7)}`
      : sanitizeSafeMapsUrl(params.rawGmapsUrl);

  return {
    latitude: rawLat,
    longitude: rawLng,
    rawLatitude: rawLat,
    rawLongitude: rawLng,
    googleMapsUrl: fallbackUrl,
    officialStationUrl: undefined,
    stationKey: undefined,
    stationName: undefined,
    distanceFromStationMeters: undefined,
    isWithinGeofence: false,
    gpsStatus: rawLat !== undefined && rawLng !== undefined ? 'GPS Non-Rekanan' : undefined
  };
}

export function buildSafeGoogleMapsLink(params: {
  googleMapsUrl?: string | null;
  gmapsUrl?: string | null;
  fuelLocation?: string | null;
  gasStation?: string | null;
  areaName?: string | null;
  gpsStatus?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): string | undefined {
  const officialStation =
    detectOfficialStationByName(params.fuelLocation) ||
    detectOfficialStationByName(params.gasStation) ||
    detectOfficialStationByName(params.areaName);

  const directOfficialUrl = sanitizeSafeMapsUrl(params.googleMapsUrl);
  if (directOfficialUrl) {
    if (
      officialStation &&
      !String(params.gpsStatus || '').startsWith('Selisih') &&
      !directOfficialUrl.includes('maps.app.goo.gl')
    ) {
      return officialStation.googleMapsUrl;
    }
    return directOfficialUrl;
  }

  if (officialStation && !String(params.gpsStatus || '').startsWith('Selisih')) {
    return officialStation.googleMapsUrl;
  }

  const legacyGmapsUrl = sanitizeSafeMapsUrl(params.gmapsUrl);
  if (legacyGmapsUrl) return legacyGmapsUrl;

  if (isValidCoordPair(params.latitude, params.longitude)) {
    return `https://www.google.com/maps?q=${Number(params.latitude).toFixed(7)},${Number(params.longitude).toFixed(7)}`;
  }

  return officialStation?.googleMapsUrl;
}
