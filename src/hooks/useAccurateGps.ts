import { useCallback, useEffect, useRef, useState } from 'react';

export interface AccurateGpsReading {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  timestamp: number;
}

export type AccurateGpsStatus = 'idle' | 'locking' | 'locked' | 'error';

export interface UseAccurateGpsOptions {
  enabled?: boolean;
  timeoutMs?: number;
}

export interface UseAccurateGpsResult {
  reading: AccurateGpsReading | null;
  status: AccurateGpsStatus;
  error: string | null;
  refreshGps: () => Promise<AccurateGpsReading | null>;
}

const HIGH_ACCURACY_OPTIONS = (timeoutMs: number): PositionOptions => ({
  enableHighAccuracy: true,
  timeout: timeoutMs,
  maximumAge: 0
});

const mapGeolocationError = (err?: GeolocationPositionError | null): string => {
  if (!err) return 'Gagal membaca koordinat GPS satelit.';
  if (err.code === 1) return 'Izin lokasi ditolak. Aktifkan GPS perangkat untuk mengunci titik SPBU.';
  if (err.code === 2) return 'Sinyal GPS satelit tidak tersedia. Pindah ke area terbuka lalu ulangi.';
  if (err.code === 3) return 'Waktu tunggu kunci GPS habis (15 detik). Tekan Refresh GPS di area terbuka.';
  return err.message || 'Gagal mengunci GPS perangkat.';
};

export function useAccurateGps(options: UseAccurateGpsOptions = {}): UseAccurateGpsResult {
  const { enabled = true, timeoutMs = 15000 } = options;
  const [reading, setReading] = useState<AccurateGpsReading | null>(null);
  const [status, setStatus] = useState<AccurateGpsStatus>(enabled ? 'locking' : 'idle');
  const [error, setError] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const readingRef = useRef<AccurateGpsReading | null>(null);
  const mountedRef = useRef(true);

  const applyPosition = useCallback((pos: GeolocationPosition): AccurateGpsReading => {
    const next: AccurateGpsReading = {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracyMeters: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : 0,
      timestamp: pos.timestamp || Date.now()
    };

    const current = readingRef.current;
    const isStaleExisting = !current || Date.now() - current.timestamp > 60_000;
    const isMoreAccurate = !current || next.accuracyMeters <= current.accuracyMeters;
    const isFreshGoodFix = next.accuracyMeters > 0 && next.accuracyMeters <= 80;

    if (isStaleExisting || isMoreAccurate || isFreshGoodFix) {
      readingRef.current = next;
      if (mountedRef.current) {
        setReading(next);
        setStatus('locked');
        setError(null);
      }
      return next;
    }

    if (mountedRef.current) {
      setStatus('locked');
      setError(null);
    }
    return current;
  }, []);

  const refreshGps = useCallback((): Promise<AccurateGpsReading | null> => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      const msg = 'Perangkat/browser tidak mendukung GPS.';
      if (mountedRef.current) {
        setStatus('error');
        setError(msg);
      }
      return Promise.resolve(null);
    }

    if (mountedRef.current) {
      setStatus(prev => (readingRef.current ? prev : 'locking'));
      setError(null);
    }

    return new Promise(resolve => {
      navigator.geolocation.getCurrentPosition(
        pos => {
          const accepted = applyPosition(pos);
          resolve(accepted);
        },
        err => {
          if (mountedRef.current && !readingRef.current) {
            setStatus('error');
            setError(mapGeolocationError(err));
          }
          resolve(readingRef.current);
        },
        HIGH_ACCURACY_OPTIONS(timeoutMs)
      );
    });
  }, [applyPosition, timeoutMs]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        try {
          navigator.geolocation.clearWatch(watchIdRef.current);
        } catch {}
        watchIdRef.current = null;
      }
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('error');
      setError('Perangkat/browser tidak mendukung GPS.');
      return;
    }

    setStatus(readingRef.current ? 'locked' : 'locking');
    setError(null);

    const opts = HIGH_ACCURACY_OPTIONS(timeoutMs);
    navigator.geolocation.getCurrentPosition(
      pos => {
        applyPosition(pos);
      },
      err => {
        if (mountedRef.current && !readingRef.current) {
          setStatus('error');
          setError(mapGeolocationError(err));
        }
      },
      opts
    );

    try {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = navigator.geolocation.watchPosition(
        pos => {
          applyPosition(pos);
        },
        err => {
          if (mountedRef.current && !readingRef.current) {
            setStatus('error');
            setError(mapGeolocationError(err));
          }
        },
        opts
      );
    } catch {
      // Ignore watchPosition initialization errors if getCurrentPosition works
    }

    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        try {
          navigator.geolocation.clearWatch(watchIdRef.current);
        } catch {}
        watchIdRef.current = null;
      }
    };
  }, [enabled, timeoutMs, applyPosition]);

  return {
    reading,
    status,
    error,
    refreshGps
  };
}
