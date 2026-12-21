import { UpperAirColumnData } from '../engine/types';

const UPPER_AIR_CACHE_STORAGE_KEY = 'tempest_wind_upper_air_v1';
const FRESH_TTL_MS = 20 * 60 * 1000; // 20 minutes
const STALE_OFFLINE_TTL_MS = 90 * 60 * 1000; // 90 minutes fallback if Open-Meteo is temporarily unreachable
const METERS_TO_FEET = 3.28084;

interface UpperAirCacheStore {
  [coordKey: string]: UpperAirColumnData;
}

const memoryCache = new Map<string, UpperAirColumnData>();
const inFlightRequests = new Map<string, Promise<UpperAirColumnData | null>>();

function buildCoordKey(latitudeDeg: number, longitudeDeg: number): string {
  return `${latitudeDeg.toFixed(2)},${longitudeDeg.toFixed(2)}`;
}

function readStorageCache(): UpperAirCacheStore {
  try {
    const raw = window.localStorage.getItem(UPPER_AIR_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as UpperAirCacheStore;
  } catch {
    return {};
  }
}

function writeStorageCache(coordKey: string, data: UpperAirColumnData): void {
  try {
    const current = readStorageCache();
    current[coordKey] = data;
    // Keep cache compact (max 6 stations)
    const entries = Object.entries(current)
      .filter(([, val]) => val && typeof val.fetchedAtMs === 'number')
      .sort((a, b) => b[1].fetchedAtMs - a[1].fetchedAtMs)
      .slice(0, 6);
    const trimmed: UpperAirCacheStore = {};
    for (const [k, v] of entries) {
      trimmed[k] = v;
    }
    window.localStorage.setItem(UPPER_AIR_CACHE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function isValidUpperAirData(value: unknown): value is UpperAirColumnData {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<UpperAirColumnData>;
  return (
    typeof v.temp850hPaF === 'number' &&
    Number.isFinite(v.temp850hPaF) &&
    typeof v.temp925hPaF === 'number' &&
    Number.isFinite(v.temp925hPaF) &&
    typeof v.freezingLevelFt === 'number' &&
    Number.isFinite(v.freezingLevelFt) &&
    typeof v.timestampMs === 'number' &&
    Number.isFinite(v.timestampMs) &&
    typeof v.fetchedAtMs === 'number' &&
    Number.isFinite(v.fetchedAtMs)
  );
}

export function getCachedUpperAirColumn(
  latitudeDeg: number | null,
  longitudeDeg: number | null,
  allowStale = false
): UpperAirColumnData | null {
  if (
    latitudeDeg == null ||
    longitudeDeg == null ||
    !Number.isFinite(latitudeDeg) ||
    !Number.isFinite(longitudeDeg)
  ) {
    return null;
  }

  const key = buildCoordKey(latitudeDeg, longitudeDeg);
  const now = Date.now();
  const maxAge = allowStale ? STALE_OFFLINE_TTL_MS : FRESH_TTL_MS;

  const fromMem = memoryCache.get(key);
  if (fromMem && now - fromMem.fetchedAtMs <= maxAge) {
    return fromMem;
  }

  const store = readStorageCache();
  const fromStorage = store[key];
  if (isValidUpperAirData(fromStorage) && now - fromStorage.fetchedAtMs <= maxAge) {
    memoryCache.set(key, fromStorage);
    return fromStorage;
  }

  return null;
}

interface OpenMeteoUpperAirResponse {
  hourly?: {
    time?: unknown[];
    temperature_850hPa?: unknown[];
    temperature_925hPa?: unknown[];
    freezing_level_height?: unknown[];
  };
}

/**
 * Fetches current hourly upper-air column temperatures (850 hPa & 925 hPa in °F)
 * and freezing level height (converted meters -> feet) from Open-Meteo for the
 * active station's GPS coordinates. Caches in memory and localStorage and
 * falls back cleanly to null when offline or unreachable.
 */
export async function fetchUpperAirColumn(
  latitudeDeg: number | null,
  longitudeDeg: number | null,
  forceRefresh = false
): Promise<UpperAirColumnData | null> {
  if (
    latitudeDeg == null ||
    longitudeDeg == null ||
    !Number.isFinite(latitudeDeg) ||
    !Number.isFinite(longitudeDeg) ||
    Math.abs(latitudeDeg) > 90 ||
    Math.abs(longitudeDeg) > 180
  ) {
    return null;
  }

  const key = buildCoordKey(latitudeDeg, longitudeDeg);

  if (!forceRefresh) {
    const fresh = getCachedUpperAirColumn(latitudeDeg, longitudeDeg, false);
    if (fresh) return fresh;
  }

  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const task = (async (): Promise<UpperAirColumnData | null> => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 8000);

    try {
      const url = new URL('https://api.open-meteo.com/v1/forecast');
      url.searchParams.set('latitude', latitudeDeg.toFixed(4));
      url.searchParams.set('longitude', longitudeDeg.toFixed(4));
      url.searchParams.set(
        'hourly',
        'temperature_850hPa,temperature_925hPa,freezing_level_height'
      );
      url.searchParams.set('temperature_unit', 'fahrenheit');
      url.searchParams.set('timeformat', 'unixtime');
      url.searchParams.set('timezone', 'GMT');
      url.searchParams.set('past_hours', '6');
      url.searchParams.set('forecast_hours', '3');

      const response = await fetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
      });

      if (!response.ok) {
        return getCachedUpperAirColumn(latitudeDeg, longitudeDeg, true);
      }

      const payload = (await response.json()) as OpenMeteoUpperAirResponse;
      const times = payload?.hourly?.time;
      const t850Arr = payload?.hourly?.temperature_850hPa;
      const t925Arr = payload?.hourly?.temperature_925hPa;
      const frzArr = payload?.hourly?.freezing_level_height;

      if (
        !Array.isArray(times) ||
        !Array.isArray(t850Arr) ||
        !Array.isArray(t925Arr) ||
        !Array.isArray(frzArr) ||
        times.length === 0
      ) {
        return getCachedUpperAirColumn(latitudeDeg, longitudeDeg, true);
      }

      const nowMs = Date.now();
      let bestIdx = -1;
      let bestDiffMs = Infinity;

      const count = Math.min(times.length, t850Arr.length, t925Arr.length, frzArr.length);
      for (let i = 0; i < count; i++) {
        const tsSec = Number(times[i]);
        const t850 = Number(t850Arr[i]);
        const t925 = Number(t925Arr[i]);
        const frzM = Number(frzArr[i]);
        if (
          !Number.isFinite(tsSec) ||
          !Number.isFinite(t850) ||
          !Number.isFinite(t925) ||
          !Number.isFinite(frzM)
        ) {
          continue;
        }
        const diffMs = Math.abs(tsSec * 1000 - nowMs);
        if (diffMs < bestDiffMs) {
          bestDiffMs = diffMs;
          bestIdx = i;
        }
      }

      if (bestIdx < 0) {
        return getCachedUpperAirColumn(latitudeDeg, longitudeDeg, true);
      }

      const result: UpperAirColumnData = {
        temp850hPaF: Number(t850Arr[bestIdx]),
        temp925hPaF: Number(t925Arr[bestIdx]),
        freezingLevelFt: Math.max(0, Math.round(Number(frzArr[bestIdx]) * METERS_TO_FEET)),
        timestampMs: Number(times[bestIdx]) * 1000,
        fetchedAtMs: nowMs,
      };

      memoryCache.set(key, result);
      writeStorageCache(key, result);
      return result;
    } catch {
      return getCachedUpperAirColumn(latitudeDeg, longitudeDeg, true);
    } finally {
      window.clearTimeout(timeoutId);
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, task);
  return task;
}
