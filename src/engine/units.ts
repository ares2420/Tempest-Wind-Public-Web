import { WindUnit } from './types';

export const MPH_TO_KNOTS = 0.86897624;
export const MPS_TO_MPH = 2.23693629;
export const MB_TO_INHG = 0.029529983;
export const KM_TO_MILES = 0.62137119;
export const MM_PER_INCH = 25.4;

export function mpsToMph(mps: number): number {
  return mps * MPS_TO_MPH;
}

export function celsiusToFahrenheit(c: number): number {
  return (c * 9) / 5 + 32;
}

export function fahrenheitToCelsius(f: number): number {
  return ((f - 32) * 5) / 9;
}

export function mbToInHg(mb: number): number {
  return mb * MB_TO_INHG;
}

export function mmToInches(mm: number): number {
  return mm / MM_PER_INCH;
}

export function kmToMiles(km: number): number {
  return km * KM_TO_MILES;
}

export function convertWindFromMph(mph: number, unit: WindUnit): number {
  const safe = Number.isFinite(mph) ? Math.max(0, mph) : 0;
  return unit === WindUnit.KNOTS ? safe * MPH_TO_KNOTS : safe;
}

export function convertWindToMph(value: number, unit: WindUnit): number {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  return unit === WindUnit.KNOTS ? safe / MPH_TO_KNOTS : safe;
}

export function windUnitLabel(unit: WindUnit): string {
  return unit === WindUnit.KNOTS ? 'kt' : 'mph';
}

export function formatWindValue(mph: number, unit: WindUnit, decimals = 1): string {
  return convertWindFromMph(mph, unit).toFixed(decimals);
}

const CARDINALS_16 = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
];

export function degreesToCardinal(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 22.5) % 16;
  return CARDINALS_16[idx];
}

export function beaufortDescriptionForMph(mph: number): string {
  const s = Math.max(0, mph);
  if (s < 1) return 'Calm';
  if (s < 4) return 'Light Air';
  if (s < 8) return 'Light Breeze';
  if (s < 13) return 'Gentle Breeze';
  if (s < 19) return 'Moderate Breeze';
  if (s < 25) return 'Fresh Breeze';
  if (s < 32) return 'Strong Breeze';
  if (s < 39) return 'Near Gale';
  if (s < 47) return 'Gale';
  if (s < 55) return 'Strong Gale';
  if (s < 64) return 'Storm';
  if (s < 73) return 'Violent Storm';
  return 'Hurricane Force';
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatTimeHMS(timestampMs: number | null | undefined, timezoneId?: string): string {
  if (timestampMs == null || !Number.isFinite(timestampMs) || timestampMs <= 0) return '--';
  const opts: Intl.DateTimeFormatOptions = {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  };
  if (timezoneId) {
    try {
      return new Intl.DateTimeFormat([], { ...opts, timeZone: timezoneId }).format(
        new Date(timestampMs)
      );
    } catch {
      // Fall back to local browser timezone
    }
  }
  return new Date(timestampMs).toLocaleTimeString([], opts);
}

export function formatNwsPeakStamp(
  directionDeg: number,
  timestampMs: number | null | undefined,
  timezoneId?: string
): string {
  if (timestampMs == null || !Number.isFinite(timestampMs) || timestampMs <= 0) {
    return degreesToCardinal(directionDeg);
  }
  return `${degreesToCardinal(directionDeg)} @ ${formatTimeHMS(timestampMs, timezoneId)}`;
}
