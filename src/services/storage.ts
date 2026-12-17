import {
  BLANK_STATION_CONNECTION,
  DEFAULT_PREFERENCES,
  DEFAULT_SITE_CALIBRATION,
  DEFAULT_VALLEY_COLD_POOL_CONFIG,
  InAppAlert,
  TempestPreferences,
  WindAlertSource,
} from '../engine/types';

const STORAGE_KEY = 'tempest_wind_web_prefs_v1';
const ALERT_LOG_PREFIX = 'tempest_wind_alert_log_v1_';
const ALERT_DEDUP_COOLDOWN_MS = 60 * 60_000;
export const EXTENDED_FRONTAL_DEDUP_COOLDOWN_MS = 3 * 60 * 60_000;
const ALERT_LOG_MAX_EVENTS = 200;

const NON_DEDUP_KEYS = new Set(['test_alert', 'notif_enabled', 'notif_denied']);

const EXTENDED_FRONTAL_COOLDOWN_KEYS = new Set([
  'frontal_stationary_boundary',
  'frontal_occluded_front',
  'frontal_boundary_zone',
  'occluded_front_passage',
]);

/**
 * Applies a 3-hour per-event-type deduplication cooldown specifically to
 * Frontal Boundary Zone and Occluded Front Passage, while keeping existing
 * cooldown / zero-cooldown behavior unchanged for Peak Gust, Elevated Wind / Gust Watch,
 * Squall, Rain, Lightning, and other alerts.
 */
export function resolveAlertDedupCooldownMs(
  eventKey: string,
  baseCooldownMs = ALERT_DEDUP_COOLDOWN_MS
): number {
  if (baseCooldownMs <= 0) return 0;
  const normalized = eventKey.trim().toLowerCase();
  if (
    EXTENDED_FRONTAL_COOLDOWN_KEYS.has(normalized) ||
    normalized.includes('stationary_boundary') ||
    normalized.includes('frontal_boundary_zone') ||
    normalized.includes('occluded_front')
  ) {
    return Math.max(baseCooldownMs, EXTENDED_FRONTAL_DEDUP_COOLDOWN_MS);
  }
  return baseCooldownMs;
}

function alertLogKeyForStation(stationKey: string | number | null | undefined): string | null {
  if (stationKey == null || String(stationKey).trim() === '') return null;
  return `${ALERT_LOG_PREFIX}${String(stationKey).trim()}`;
}

export function inferAlertEventKey(alert: InAppAlert): string {
  if (alert.eventKey && alert.eventKey.trim().length > 0) return alert.eventKey;
  const idx = alert.id.lastIndexOf('_');
  if (idx > 0 && /^\d+$/.test(alert.id.slice(idx + 1))) {
    return alert.id.slice(0, idx);
  }
  return alert.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

export function sanitizeAlertMessage(title: string, message: string): string {
  const cleanTitle = title.trim();
  let cleanMsg = message.trim();
  if (cleanTitle.length > 0) {
    const escaped = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefixRe = new RegExp(`^(?:${escaped}\\s*[:\\-–—•]\\s*)+`, 'i');
    cleanMsg = cleanMsg.replace(prefixRe, '').trim();
  }

  // Convert any legacy metric overcast/ceiling readout (e.g. "overcast 431m") strictly to US Imperial feet
  cleanMsg = cleanMsg.replace(
    /\bovercast\s+(\d+(?:\.\d+)?)\s*m\b/gi,
    (_match, metersStr: string) => {
      const ft = Math.round(Number(metersStr) * 3.28084);
      return `overcast Est. ${ft.toLocaleString()} ft`;
    }
  );

  // Clean legacy redundant 3-hour pressure drop wording (e.g. "with steep drop -0.13 inHg/3h")
  cleanMsg = cleanMsg
    .replace(/\s+with\s+steep\s+drop\s+[+-]?\d+(?:\.\d+)?\s*inHg\/3h/gi, ' • steep barometric drop')
    .replace(/\bsteep\s+drop\s+[+-]?\d+(?:\.\d+)?\s*inHg\/3h/gi, 'steep barometric drop')
    .replace(/\s+with\s+(moistening\s+spread|low\s+stratus|overcast\s+Est\.)/gi, ' • $1')
    .replace(/\s+·\s+(moistening\s+spread|low\s+stratus|overcast\s+Est\.|steep\s+barometric\s+drop)/gi, ' • $1')
    .replace(/\.$/, '')
    .trim();

  if (cleanMsg.length > 0) {
    cleanMsg = cleanMsg.charAt(0).toUpperCase() + cleanMsg.slice(1);
  }
  return cleanMsg;
}

export function mergeAndDeduplicateAlertLog(
  existing: InAppAlert[],
  incoming: InAppAlert[],
  cooldownMs = ALERT_DEDUP_COOLDOWN_MS,
  maxEvents = ALERT_LOG_MAX_EVENTS
): InAppAlert[] {
  const combined = [...existing, ...incoming].filter(
    (item) =>
      item &&
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.message === 'string' &&
      typeof item.timestampMs === 'number' &&
      Number.isFinite(item.timestampMs)
  );

  // Process chronologically ascending so earliest occurrence in each 60-minute window wins
  combined.sort((a, b) => {
    if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
    // Prefer live alerts over backfilled alerts if timestamps match identically
    if (a.source === 'live' && b.source !== 'live') return -1;
    if (b.source === 'live' && a.source !== 'live') return 1;
    return a.id.localeCompare(b.id);
  });

  const accepted: InAppAlert[] = [];
  const lastByKey = new Map<string, number>();
  const seenIds = new Set<string>();

  for (const item of combined) {
    if (seenIds.has(item.id)) continue;
    const key = inferAlertEventKey(item);
    const effectiveCooldownMs = resolveAlertDedupCooldownMs(key, cooldownMs);
    if (!NON_DEDUP_KEYS.has(key) && effectiveCooldownMs > 0) {
      const prevTs = lastByKey.get(key);
      if (prevTs != null && item.timestampMs - prevTs < effectiveCooldownMs) {
        continue;
      }
      lastByKey.set(key, item.timestampMs);
    }
    seenIds.add(item.id);
    accepted.push({
      ...item,
      eventKey: key,
      message: sanitizeAlertMessage(item.title, item.message),
    });
  }

  // Return newest first, capped at newest 200 events
  return accepted.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, maxEvents);
}

export function loadAlertHistory(stationKey: string | number | null | undefined): InAppAlert[] {
  const storageKey = alertLogKeyForStation(stationKey);
  if (!storageKey) return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return mergeAndDeduplicateAlertLog(parsed as InAppAlert[], [], ALERT_DEDUP_COOLDOWN_MS, ALERT_LOG_MAX_EVENTS);
  } catch {
    return [];
  }
}

export function saveAlertHistory(
  stationKey: string | number | null | undefined,
  events: InAppAlert[]
): void {
  const storageKey = alertLogKeyForStation(stationKey);
  if (!storageKey) return;
  try {
    const pruned = events.slice(0, ALERT_LOG_MAX_EVENTS);
    window.localStorage.setItem(storageKey, JSON.stringify(pruned));
  } catch {
    // Ignore quota/storage errors in restricted browser modes
  }
}

export function clearAlertHistoryStorage(stationKey: string | number | null | undefined): void {
  const storageKey = alertLogKeyForStation(stationKey);
  if (!storageKey) return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage errors
  }
}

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
      severeConvectiveRiskEnabled:
        typeof parsed?.severeConvectiveRiskEnabled === 'boolean'
          ? parsed.severeConvectiveRiskEnabled
          : DEFAULT_PREFERENCES.severeConvectiveRiskEnabled,
      windAlertSource:
        parsed?.windAlertSource === WindAlertSource.RAW_SENSOR
          ? WindAlertSource.RAW_SENSOR
          : WindAlertSource.ADJUSTED_10M,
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
