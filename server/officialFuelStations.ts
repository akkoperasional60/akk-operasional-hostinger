export interface ServerOfficialFuelStation {
  key: 'farly' | 'gajah_mada';
  choiceLabel: 'Farly' | 'Gajah Mada';
  stationName: string;
  latitude: number;
  longitude: number;
  googleMapsUrl: string;
  geofenceRadiusMeters: number;
  keywords: string[];
}

export const SERVER_SPBU_GEOFENCE_METERS = 250;

export const SERVER_OFFICIAL_FUEL_STATIONS: Record<'farly' | 'gajah_mada', ServerOfficialFuelStation> = {
  farly: {
    key: 'farly',
    choiceLabel: 'Farly',
    stationName: 'SPBU Farly (Kalipuro / Banyuwangi)',
    latitude: -8.1794680,
    longitude: 114.3775310,
    googleMapsUrl: 'https://maps.app.goo.gl/sdptwuGu3Gyp4toM8',
    geofenceRadiusMeters: SERVER_SPBU_GEOFENCE_METERS,
    keywords: ['farly']
  },
  gajah_mada: {
    key: 'gajah_mada',
    choiceLabel: 'Gajah Mada',
    stationName: 'SPBU Gajah Mada (Banyuwangi)',
    latitude: -8.2216230,
    longitude: 114.3619850,
    googleMapsUrl: 'https://maps.app.goo.gl/AaJ2KZef8w8N4QvD7',
    geofenceRadiusMeters: SERVER_SPBU_GEOFENCE_METERS,
    keywords: ['gajah mada', 'gajahmada']
  }
};

export const SERVER_OFFICIAL_FUEL_STATION_LIST: ServerOfficialFuelStation[] = [
  SERVER_OFFICIAL_FUEL_STATIONS.farly,
  SERVER_OFFICIAL_FUEL_STATIONS.gajah_mada
];

export function sanitizeServerMapsUrl(rawUrl?: unknown): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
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

export function calculateServerDistanceMeters(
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

export function detectServerOfficialStation(name?: unknown): ServerOfficialFuelStation | null {
  const lower = String(name || '').toLowerCase().trim();
  if (!lower) return null;
  if (lower.includes('spbu lain') || lower.includes('urgent')) return null;
  for (const station of SERVER_OFFICIAL_FUEL_STATION_LIST) {
    if (station.keywords.some(kw => lower.includes(kw))) {
      return station;
    }
  }
  return null;
}

const isValidCoord = (lat: unknown, lng: unknown): boolean => {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    lat !== null &&
    lat !== undefined &&
    lat !== '' &&
    lng !== null &&
    lng !== undefined &&
    lng !== '' &&
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    Math.abs(nLat) <= 90 &&
    Math.abs(nLng) <= 180 &&
    !(Math.abs(nLat) < 0.0001 && Math.abs(nLng) < 0.0001)
  );
};

export interface ServerFuelGpsResolution {
  latitude: number | undefined;
  longitude: number | undefined;
  rawLatitude: number | undefined;
  rawLongitude: number | undefined;
  googleMapsUrl: string | undefined;
  officialStationUrl: string | undefined;
  stationKey: 'farly' | 'gajah_mada' | undefined;
  gpsStatus: string | undefined;
  distanceFromStationMeters: number | undefined;
}

export function resolveServerFuelStationGps(params: {
  fuelLocation?: unknown;
  gasStation?: unknown;
  areaName?: unknown;
  notes?: unknown;
  rawLat?: unknown;
  rawLng?: unknown;
  rawGmapsUrl?: unknown;
}): ServerFuelGpsResolution {
  const hasRaw = isValidCoord(params.rawLat, params.rawLng);
  const rawLat = hasRaw ? Number(params.rawLat) : undefined;
  const rawLng = hasRaw ? Number(params.rawLng) : undefined;

  const selectedStation =
    detectServerOfficialStation(params.fuelLocation) ||
    detectServerOfficialStation(params.gasStation) ||
    detectServerOfficialStation(params.areaName) ||
    detectServerOfficialStation(params.notes);

  let matchedStation = selectedStation;
  if (!matchedStation && rawLat !== undefined && rawLng !== undefined) {
    for (const station of SERVER_OFFICIAL_FUEL_STATION_LIST) {
      const dist = calculateServerDistanceMeters(rawLat, rawLng, station.latitude, station.longitude);
      if (dist <= SERVER_SPBU_GEOFENCE_METERS) {
        matchedStation = station;
        break;
      }
    }
  }

  if (matchedStation) {
    if (rawLat !== undefined && rawLng !== undefined) {
      const dist = calculateServerDistanceMeters(
        rawLat,
        rawLng,
        matchedStation.latitude,
        matchedStation.longitude
      );
      if (dist <= SERVER_SPBU_GEOFENCE_METERS) {
        return {
          latitude: matchedStation.latitude,
          longitude: matchedStation.longitude,
          rawLatitude: rawLat,
          rawLongitude: rawLng,
          googleMapsUrl: matchedStation.googleMapsUrl,
          officialStationUrl: matchedStation.googleMapsUrl,
          stationKey: matchedStation.key,
          gpsStatus: 'Sesuai Titik SPBU',
          distanceFromStationMeters: dist
        };
      }
      return {
        latitude: rawLat,
        longitude: rawLng,
        rawLatitude: rawLat,
        rawLongitude: rawLng,
        googleMapsUrl: `https://www.google.com/maps?q=${rawLat.toFixed(7)},${rawLng.toFixed(7)}`,
        officialStationUrl: matchedStation.googleMapsUrl,
        stationKey: matchedStation.key,
        gpsStatus: `Selisih ${dist}m dari SPBU`,
        distanceFromStationMeters: dist
      };
    }

    return {
      latitude: matchedStation.latitude,
      longitude: matchedStation.longitude,
      rawLatitude: undefined,
      rawLongitude: undefined,
      googleMapsUrl: matchedStation.googleMapsUrl,
      officialStationUrl: matchedStation.googleMapsUrl,
      stationKey: matchedStation.key,
      gpsStatus: 'Sesuai Titik SPBU',
      distanceFromStationMeters: 0
    };
  }

  const fallbackUrl =
    rawLat !== undefined && rawLng !== undefined
      ? `https://www.google.com/maps?q=${rawLat.toFixed(7)},${rawLng.toFixed(7)}`
      : sanitizeServerMapsUrl(params.rawGmapsUrl);

  return {
    latitude: rawLat,
    longitude: rawLng,
    rawLatitude: rawLat,
    rawLongitude: rawLng,
    googleMapsUrl: fallbackUrl,
    officialStationUrl: undefined,
    stationKey: undefined,
    gpsStatus: rawLat !== undefined && rawLng !== undefined ? 'GPS Non-Rekanan' : undefined,
    distanceFromStationMeters: undefined
  };
}
