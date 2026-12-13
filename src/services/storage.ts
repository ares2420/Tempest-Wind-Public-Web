import {
  BLANK_STATION_CONNECTION,
  DEFAULT_PREFERENCES,
  DEFAULT_SITE_CALIBRATION,
  DEFAULT_VALLEY_COLD_POOL_CONFIG,
  TempestPreferences,
} from '../engine/types';

const STORAGE_KEY = 'tempest_wind_web_prefs_v1';

export function loadPreferences(): TempestPreferences {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_PREFERENCES);
    const parsed = JSON.parse(raw);
    const parsedTrim =
      typeof parsed?.rainCalibrationTrim === 'number' &&
      Number.isFinite(parsed.rainCalibrationTrim) &&
      parsed.rainCalibrationTrim >= 0.8 &&
      parsed.rainCalibrationTrim <= 1.3
        ? parsed.rainCalibrationTrim
        : DEFAULT_PREFERENCES.rainCalibrationTrim;
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      rainCalibrationTrim: parsedTrim,
      stationConnection: {
        ...BLANK_STATION_CONNECTION,
        ...(parsed?.stationConnection ?? {}),
      },
      siteCalibration: {
        ...DEFAULT_SITE_CALIBRATION,
        ...(parsed?.siteCalibration ?? {}),
        rainGaugeMultiplier: parsedTrim,
        sectorCalibrations: {
          ...(parsed?.siteCalibration?.sectorCalibrations ?? {}),
        },
        valleyColdPool: {
          ...DEFAULT_VALLEY_COLD_POOL_CONFIG,
          ...(parsed?.siteCalibration?.valleyColdPool ?? {}),
        },
      },
    };
  } catch {
    return structuredClone(DEFAULT_PREFERENCES);
  }
}

export function savePreferences(prefs: TempestPreferences): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota/storage errors in restricted browser modes
  }
}

export function clearStoredCredentials(prefs: TempestPreferences): TempestPreferences {
  const next: TempestPreferences = {
    ...prefs,
    personalAccessToken: '',
    stationConnection: { ...BLANK_STATION_CONNECTION },
  };
  savePreferences(next);
  return next;
}
