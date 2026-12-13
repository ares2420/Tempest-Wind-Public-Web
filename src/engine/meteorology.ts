import {
  BatteryHealthStatus,
  CoolingRegime,
  DEFAULT_SITE_CALIBRATION,
  DistributionBin,
  EMPTY_FRONTAL_BOUNDARY,
  FeelsLikeMode,
  FrontalBoundaryAnalysis,
  FrontalRegime,
  HistoryPoint,
  LightningStrikeEvent,
  PrecipitationPhase,
  PrecipitationPhaseAnalysis,
  SiteCalibrationConfig,
  SkyCoverEstimate,
  StormConditionLevel,
  StormInterval,
  StormObservation,
  StormTelemetrySummary,
  SurfaceHazardRisk,
  ThermalComfortIndex,
  ThermalComfortMode,
  ValleyColdPoolStage,
} from './types';
import { calibrateRainIncrementBase } from './calibration';
import { celsiusToFahrenheit, clamp, degreesToCardinal, fahrenheitToCelsius } from './units';

const METERS_TO_FEET = 3.28084;
const VALLEY_STAGE1_SOLAR_MAX_WM2 = 25.0;
const VALLEY_STAGE1_CALM_WIND_MIN_MPH = 5.5;
const VALLEY_STAGE2_SPREAD_MAX_F = 4.0;

export function calculateDewPointF(airTempF: number, relativeHumidityPct: number): number {
  const tempC = fahrenheitToCelsius(airTempF);
  const rh = clamp(relativeHumidityPct, 1, 100);
  const a = 17.625;
  const b = 243.04;
  const gamma = Math.log(rh / 100.0) + (a * tempC) / (b + tempC);
  const dpC = (b * gamma) / (a - gamma);
  return celsiusToFahrenheit(dpC);
}

/**
 * Stull (2011) empirical wet-bulb temperature approximation adjusted for station pressure.
 */
export function calculateWetBulbTempF(
  airTempF: number,
  relativeHumidityPct: number,
  stationPressureMb = 1013.25
): number {
  const t = fahrenheitToCelsius(airTempF);
  const rh = clamp(relativeHumidityPct, 1, 100);
  const twC =
    t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(t + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) -
    4.686035;
  // Subtle altitude pressure correction (~0.12°C per 100 mb below sea level in dry air)
  const pressureAdjC =
    ((1013.25 - clamp(stationPressureMb, 700, 1060)) / 100.0) * 0.12 * (1 - rh / 100);
  return celsiusToFahrenheit(Math.min(t, twC - pressureAdjC));
}

export function calculateDeltaTF(airTempF: number, wetBulbTempF: number): number {
  return Math.max(0, airTempF - wetBulbTempF);
}

/**
 * Moist air density (kg/m^3) from air temperature, relative humidity, and station pressure.
 */
export function calculateAirDensityKgM3(
  airTempF: number,
  relativeHumidityPct: number,
  stationPressureMb: number
): number {
  const tempC = fahrenheitToCelsius(airTempF);
  const tempK = tempC + 273.15;
  const rh = clamp(relativeHumidityPct, 0, 100) / 100;
  const pPa = clamp(stationPressureMb, 700, 1080) * 100;
  const esPa = 610.78 * Math.exp((17.27 * tempC) / (tempC + 237.3));
  const pvPa = rh * esPa;
  const pdPa = Math.max(0, pPa - pvPa);
  const Rd = 287.058;
  const Rv = 461.495;
  return pdPa / (Rd * tempK) + pvPa / (Rv * tempK);
}

export function calculateThermalComfortIndex(params: {
  airTempF: number;
  windSpeedMph: number;
  relativeHumidityPct: number;
  openTerrainWindMph?: number;
  solarRadiationWm2?: number;
  isValleyColdPool?: boolean;
  valleyColdPoolOffsetF?: number;
  feelsLikeMode?: FeelsLikeMode;
}): ThermalComfortIndex {
  const {
    airTempF,
    windSpeedMph,
    relativeHumidityPct,
    openTerrainWindMph,
    solarRadiationWm2 = 0,
    isValleyColdPool = false,
    valleyColdPoolOffsetF = 0,
    feelsLikeMode = FeelsLikeMode.MICROCLIMATE,
  } = params;

  const rawWind = Math.max(0, windSpeedMph);
  const rh = clamp(relativeHumidityPct, 0, 100);

  // PURE NWS MODE: strictly raw station air temp + raw station wind speed, zero valley cold-pool offset
  if (feelsLikeMode === FeelsLikeMode.PURE_NWS) {
    // Standard NWS Wind Chill (T <= 50°F and raw wind > 3.0 mph)
    if (airTempF <= 50.0 && rawWind > 3.0) {
      const vPow = Math.pow(rawWind, 0.16);
      const rawWc = 35.74 + 0.6215 * airTempF - 35.75 * vPow + 0.4275 * airTempF * vPow;
      const wc = Math.min(airTempF, rawWc);
      const delta = wc - airTempF;
      const advisory =
        wc <= 0
          ? 'Extreme Cold'
          : wc <= 20
          ? 'Bitter Chill'
          : wc <= 32
          ? 'Freezing Chill'
          : 'Brisk Wind';
      return {
        mode: ThermalComfortMode.WIND_CHILL,
        indexTempF: wc,
        airTempF,
        windSpeedMph: rawWind,
        effectLabel: `${delta.toFixed(1)}°F NWS wind chill`,
        advisory,
      };
    }

    // Standard NWS Rothfusz Heat Index (T >= 80°F and RH >= 40%)
    if (airTempF >= 80.0 && rh >= 40) {
      const t = airTempF;
      const hi =
        -42.379 +
        2.04901523 * t +
        10.14333127 * rh -
        0.22475541 * t * rh -
        0.00683783 * t * t -
        0.05481717 * rh * rh +
        0.00122874 * t * t * rh +
        0.00085282 * t * rh * rh -
        0.00000199 * t * t * rh * rh;
      const delta = hi - airTempF;
      const advisory =
        hi >= 105
          ? 'Heat Danger'
          : hi >= 95
          ? 'Excessive Heat'
          : hi >= 88
          ? 'Heat Caution'
          : 'Warm & Humid';
      return {
        mode: ThermalComfortMode.HEAT_INDEX,
        indexTempF: hi,
        airTempF,
        windSpeedMph: rawWind,
        effectLabel: `+${Math.max(0, delta).toFixed(1)}°F NWS heat index`,
        advisory,
      };
    }

    // Pure NWS outside Wind Chill / Heat Index thresholds: exact air temp, no wind chill
    const advisory =
      airTempF <= 32
        ? 'Freezing'
        : airTempF < 42
        ? 'Cold'
        : airTempF < 55
        ? 'Cool'
        : airTempF <= 75
        ? 'Comfortable'
        : 'Warm';
    return {
      mode: ThermalComfortMode.FEELS_LIKE,
      indexTempF: airTempF,
      airTempF,
      windSpeedMph: rawWind,
      effectLabel: 'No wind chill',
      advisory,
    };
  }

  // MICROCLIMATE MODE (Default): NWS Wind Chill / Heat Index + relief-scaled Valley Cold Pool offset
  const effWind = Math.max(0, openTerrainWindMph ?? rawWind);
  const coldPoolDropF =
    airTempF < 65.0 && solarRadiationWm2 < VALLEY_STAGE1_SOLAR_MAX_WM2
      ? valleyColdPoolOffsetF > 0
        ? clamp(valleyColdPoolOffsetF, 0, 3.5)
        : isValleyColdPool
        ? 2.2
        : 0
      : 0;

  // NWS Wind Chill Formula (T <= 50°F and Wind > 3.0 mph) + tapered valley cold pool
  if (airTempF <= 50.0 && effWind > 3.0) {
    const vPow = Math.pow(effWind, 0.16);
    const rawWc = 35.74 + 0.6215 * airTempF - 35.75 * vPow + 0.4275 * airTempF * vPow;
    const wc = Math.min(airTempF, rawWc) - coldPoolDropF;
    const delta = wc - airTempF;
    const advisory =
      wc <= 0
        ? 'Extreme Cold'
        : wc <= 20
        ? 'Bitter Chill'
        : wc <= 32
        ? 'Freezing Chill'
        : 'Brisk Wind';
    return {
      mode: ThermalComfortMode.WIND_CHILL,
      indexTempF: wc,
      airTempF,
      windSpeedMph: effWind,
      effectLabel:
        coldPoolDropF >= 0.1
          ? `${delta.toFixed(1)}°F chill + valley pool`
          : `${delta.toFixed(1)}°F wind chill`,
      advisory,
    };
  }

  // NWS Rothfusz Heat Index (T >= 80°F and RH >= 40%)
  if (airTempF >= 80.0 && rh >= 40) {
    const t = airTempF;
    const hi =
      -42.379 +
      2.04901523 * t +
      10.14333127 * rh -
      0.22475541 * t * rh -
      0.00683783 * t * t -
      0.05481717 * rh * rh +
      0.00122874 * t * t * rh +
      0.00085282 * t * rh * rh -
      0.00000199 * t * t * rh * rh;
    const delta = hi - airTempF;
    const advisory =
      hi >= 105
        ? 'Heat Danger'
        : hi >= 95
        ? 'Excessive Heat'
        : hi >= 88
        ? 'Heat Caution'
        : 'Warm & Humid';
    return {
      mode: ThermalComfortMode.HEAT_INDEX,
      indexTempF: hi,
      airTempF,
      windSpeedMph: effWind,
      effectLabel: `+${Math.max(0, delta).toFixed(1)}°F humidity load`,
      advisory,
    };
  }

  // Cool & Temperate Microclimate Feels Like:
  // Never artificially inflate above air temperature in cool conditions (< 65°F) with low/no sun.
  let feelsLikeF: number;
  if (airTempF < 65.0) {
    const breezeChillF = effWind >= 1.5 ? clamp(effWind * 0.35, 0, 2.5) : 0;
    const sunWarmthF =
      solarRadiationWm2 >= 150 ? clamp(((solarRadiationWm2 - 150) / 700) * 3.0, 0, 3.0) : 0;
    feelsLikeF = airTempF - breezeChillF - coldPoolDropF + sunWarmthF;
    if (solarRadiationWm2 < VALLEY_STAGE1_SOLAR_MAX_WM2) {
      feelsLikeF = Math.min(airTempF - coldPoolDropF, feelsLikeF);
    }
  } else {
    const tempC = fahrenheitToCelsius(airTempF);
    const vaporPressureHpa = (rh / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC));
    const windMps = effWind / 2.23693629;
    const solarBoostC =
      solarRadiationWm2 >= 120 ? clamp(((solarRadiationWm2 - 120) / 800) * 1.6, 0, 1.6) : 0;
    const apparentC = tempC + 0.33 * vaporPressureHpa - 0.70 * windMps - 4.0 + solarBoostC;
    feelsLikeF = celsiusToFahrenheit(apparentC);
  }

  const delta = feelsLikeF - airTempF;
  const advisory =
    feelsLikeF <= 32
      ? 'Freezing'
      : feelsLikeF < 42
      ? 'Cold'
      : feelsLikeF < 55
      ? 'Cool'
      : feelsLikeF <= 75
      ? 'Comfortable'
      : 'Warm';

  let effectLabel: string;
  if (coldPoolDropF >= 0.1) {
    effectLabel = `${delta.toFixed(1)}°F valley cold pool`;
  } else if (Math.abs(delta) < 0.4) {
    effectLabel = 'Matches air temp';
  } else {
    effectLabel = `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}°F vs air`;
  }

  return {
    mode: ThermalComfortMode.FEELS_LIKE,
    indexTempF: feelsLikeF,
    airTempF,
    windSpeedMph: effWind,
    effectLabel,
    advisory,
  };
}

export function resolveBatteryHealthStatus(
  batteryVolts: number,
  solarRadiationWm2: number
): BatteryHealthStatus {
  if (batteryVolts > 0 && batteryVolts < 2.40) {
    return BatteryHealthStatus.LOW_VOLTAGE;
  }
  if (solarRadiationWm2 >= 120 && batteryVolts >= 2.55) {
    return BatteryHealthStatus.SOLAR_CHARGING;
  }
  return BatteryHealthStatus.NORMAL_RESERVE;
}

export function batteryHealthLabel(status: BatteryHealthStatus): string {
  switch (status) {
    case BatteryHealthStatus.SOLAR_CHARGING:
      return 'Solar Charging';
    case BatteryHealthStatus.LOW_VOLTAGE:
      return 'Low Voltage';
    case BatteryHealthStatus.NORMAL_RESERVE:
      return 'Normal Reserve';
  }
}

export function surfaceHazardCompactLabel(hazard: SurfaceHazardRisk): string {
  switch (hazard) {
    case SurfaceHazardRisk.BLACK_ICE:
      return 'Black Ice Risk';
    case SurfaceHazardRisk.FROST:
      return 'Frost Risk';
    case SurfaceHazardRisk.NONE:
      return '';
  }
}

export function estimateSkyCover(params: {
  solarRadiationWm2: number;
  cloudBaseStatus: string;
  timestampMs: number;
  latitudeDeg: number | null;
  longitudeDeg: number | null;
  timezoneId: string;
}): SkyCoverEstimate {
  const { solarRadiationWm2, timestampMs, latitudeDeg, longitudeDeg } = params;
  const date = new Date(timestampMs > 0 ? timestampMs : Date.now());
  const lat = latitudeDeg ?? 40.0;
  const lon = longitudeDeg ?? -75.0;

  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - startOfYear) / 86_400_000);
  const declRad = ((23.44 * Math.PI) / 180) * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const solarTime = (utcHours + lon / 15 + 24) % 24;
  const hourAngleRad = ((solarTime - 12) * 15 * Math.PI) / 180;
  const latRad = (lat * Math.PI) / 180;
  const sinElev =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad);
  const elevDeg = (Math.asin(clamp(sinElev, -1, 1)) * 180) / Math.PI;

  if (elevDeg < 4 && solarRadiationWm2 < 12) {
    return { label: 'Night', clearSkyRatio: null, isNight: true };
  }

  const clearSkyWm2 = Math.max(40, 1080 * Math.max(0.05, sinElev) * 0.78);
  const ratio = clamp(solarRadiationWm2 / clearSkyWm2, 0, 1.2);
  let label = 'Clear';
  if (ratio < 0.25) label = 'Overcast';
  else if (ratio < 0.50) label = 'Mostly Cloudy';
  else if (ratio < 0.72) label = 'Partly Cloudy';
  else if (ratio < 0.88) label = 'Mostly Clear';

  return { label, clearSkyRatio: ratio, isNight: false };
}

/**
 * Scales Valley Cold-Pool sensitivity, drainage wind allowance, dew point spread window,
 * and surface radiational cooling depression proportionally to the station's GPS-measured
 * valley-to-ridge elevation relief (Δz).
 */
export interface ValleyBasinSensitivity {
  enabled: boolean;
  reliefFt: number;
  reliefMeters: number;
  depthFactor: number;
  effectiveCalmWindMph: number;
  effectiveDewPointSpreadF: number;
  fogSpreadThresholdF: number;
  frostAirTempCutoffF: number;
  basinCoolingOffsetF: number;
  feelsLikeOffsetF: number;
}

export function computeValleyBasinSensitivity(
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION
): ValleyBasinSensitivity {
  const vcp = siteCalibration.valleyColdPool;
  const gpsReliefFt =
    siteCalibration.detectedMaxRidgeReliefMeters != null &&
    Number.isFinite(siteCalibration.detectedMaxRidgeReliefMeters) &&
    siteCalibration.detectedMaxRidgeReliefMeters > 0
      ? siteCalibration.detectedMaxRidgeReliefMeters * METERS_TO_FEET
      : 0;

  const reliefFt = vcp.enabled ? Math.max(vcp.elevationOffsetFt, Math.round(gpsReliefFt)) : 0;
  const reliefMeters = reliefFt / METERS_TO_FEET;

  if (!vcp.enabled || reliefFt <= 0) {
    return {
      enabled: false,
      reliefFt: 0,
      reliefMeters: 0,
      depthFactor: 0,
      effectiveCalmWindMph: Math.max(VALLEY_STAGE1_CALM_WIND_MIN_MPH, vcp.calmWindThresholdMph),
      effectiveDewPointSpreadF: Math.max(VALLEY_STAGE2_SPREAD_MAX_F, vcp.dewPointSpreadThresholdF),
      fogSpreadThresholdF: 2.2,
      frostAirTempCutoffF: 36.0,
      basinCoolingOffsetF: 0,
      feelsLikeOffsetF: 0,
    };
  }

  // Normalized basin depth factor: ~65ft (20m) -> 0.15, ~300ft (90m) -> 0.50, ~600ft+ (180m+) -> 1.0–1.35
  const depthFactor = clamp((reliefFt - 40) / 520, 0.15, 1.35);

  // Stage 1 calm wind threshold is at least 5.5 mph (scaling gently upward for deeper valleys)
  const effectiveCalmWindMph = clamp(
    Math.max(VALLEY_STAGE1_CALM_WIND_MIN_MPH, vcp.calmWindThresholdMph) + depthFactor * 0.75,
    VALLEY_STAGE1_CALM_WIND_MIN_MPH,
    8.5
  );
  // Stage 2 Fog / Frost Saturation trigger is <= 4.0°F (widening gently in very deep hollows)
  const effectiveDewPointSpreadF = clamp(
    Math.max(VALLEY_STAGE2_SPREAD_MAX_F, vcp.dewPointSpreadThresholdF + depthFactor * 0.5),
    VALLEY_STAGE2_SPREAD_MAX_F,
    5.0
  );
  const fogSpreadThresholdF = effectiveDewPointSpreadF;
  const frostAirTempCutoffF = clamp(36.0 + depthFactor * 2.2, 36.0, 39.2);
  // Estimated nocturnal valley-floor surface cooling depression (°F)
  const basinCoolingOffsetF = Math.round(clamp(1.8 + depthFactor * 2.0, 1.8, 4.2) * 10) / 10;
  // Microclimate Feels Like cold-pooling offset strictly in -2.0°F to -3.5°F scaled by GPS Δz
  const feelsLikeOffsetF = Math.round(clamp(2.0 + depthFactor * 1.35, 2.0, 3.5) * 10) / 10;

  return {
    enabled: true,
    reliefFt,
    reliefMeters,
    depthFactor,
    effectiveCalmWindMph,
    effectiveDewPointSpreadF,
    fogSpreadThresholdF,
    frostAirTempCutoffF,
    basinCoolingOffsetF,
    feelsLikeOffsetF,
  };
}

/**
 * Computes the Microclimate ground-level Valley Cold Pool negative offset (-2.0°F to -3.5°F)
 * during night/twilight (< 25 W/m², dry), tapering smoothly down to 0°F as sustained wind
 * rises above 5.5 mph (over 5.5–10.5 mph) to avoid double-counting during breezy mixing.
 */
export function computeTaperedValleyFeelsLikeOffsetF(params: {
  siteCalibration: SiteCalibrationConfig;
  solarRadiationWm2: number;
  sustainedWindMph: number;
  isActiveHapticRain: boolean;
}): number {
  const { siteCalibration, solarRadiationWm2, sustainedWindMph, isActiveHapticRain } = params;
  const basin = computeValleyBasinSensitivity(siteCalibration);
  if (!basin.enabled || isActiveHapticRain || solarRadiationWm2 >= VALLEY_STAGE1_SOLAR_MAX_WM2) {
    return 0;
  }
  const safeWind = Math.max(0, sustainedWindMph);
  if (safeWind <= VALLEY_STAGE1_CALM_WIND_MIN_MPH) {
    return basin.feelsLikeOffsetF;
  }
  // Smooth linear taper from 5.5 mph (100%) down to 10.5 mph (0%) as nocturnal inversion mixes out
  const taper = clamp(1.0 - (safeWind - VALLEY_STAGE1_CALM_WIND_MIN_MPH) / 5.0, 0, 1);
  return Math.round(basin.feelsLikeOffsetF * taper * 10) / 10;
}

/**
 * Evaluates the Two-Stage Valley Cold Pool Trigger:
 * - Stage 1 (Active Valley Cold Pool / Nocturnal Inversion): Valley Cold Pool enabled,
 *   dry (no active haptic rain), night/twilight (solar < 25 W/m²), and calm wind (<= 5.5 mph)
 *   — regardless of dew point spread.
 * - Stage 2 (Valley Fog / Frost Saturation Risk): Stage 1 active AND dew point spread <= 4.0°F.
 */
export function evaluateValleyColdPoolStage(params: {
  siteCalibration: SiteCalibrationConfig;
  solarRadiationWm2: number;
  sustainedWindMph: number;
  dewPointSpreadF: number;
  isActiveHapticRain: boolean;
}): { stage: ValleyColdPoolStage; basin: ValleyBasinSensitivity } {
  const {
    siteCalibration,
    solarRadiationWm2,
    sustainedWindMph,
    dewPointSpreadF,
    isActiveHapticRain,
  } = params;
  const basin = computeValleyBasinSensitivity(siteCalibration);

  if (!basin.enabled || isActiveHapticRain) {
    return { stage: ValleyColdPoolStage.INACTIVE, basin };
  }

  const isStage1 =
    solarRadiationWm2 < VALLEY_STAGE1_SOLAR_MAX_WM2 &&
    sustainedWindMph <= basin.effectiveCalmWindMph;

  if (!isStage1) {
    return { stage: ValleyColdPoolStage.INACTIVE, basin };
  }

  if (dewPointSpreadF <= basin.effectiveDewPointSpreadF) {
    return { stage: ValleyColdPoolStage.STAGE_2_SATURATION, basin };
  }

  return { stage: ValleyColdPoolStage.STAGE_1_INVERSION, basin };
}

/**
 * Vector-averaged circular mean wind direction (degrees 0..360) weighted by wind speed.
 */
function circularMeanDirectionDeg(samples: StormObservation[]): number | null {
  let sinSum = 0;
  let cosSum = 0;
  let totalW = 0;
  for (const s of samples) {
    if (!Number.isFinite(s.directionDeg)) continue;
    const w = Math.max(0.35, s.avgMph);
    const rad = (s.directionDeg * Math.PI) / 180;
    sinSum += Math.sin(rad) * w;
    cosSum += Math.cos(rad) * w;
    totalW += w;
  }
  if (totalW <= 0) return null;
  return (((Math.atan2(sinSum, cosSum) * 180) / Math.PI) + 360) % 360;
}

/**
 * Signed shortest angular shift from degA to degB in (-180, +180]:
 * positive = veering (clockwise), negative = backing (counter-clockwise).
 */
function signedAngularShiftDeg(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

/**
 * Multi-window Cold Front & Air-Mass Boundary Detector.
 * Evaluates directional veering/backing, dew point drop (ΔTd), barometric pressure
 * fall-then-rise trough inflection (inHg/hr), and gust surge across 1h/3h/6h/12h/24h windows.
 */
export function analyzeFrontalBoundary(params: {
  windowObservations: StormObservation[];
  interval: StormInterval;
  pressureDelta3HrInHg: number;
}): FrontalBoundaryAnalysis {
  const { windowObservations, interval, pressureDelta3HrInHg } = params;
  if (windowObservations.length < 4) {
    return {
      ...EMPTY_FRONTAL_BOUNDARY,
      summary: `Collecting ${interval} observations to analyze wind shift, dew point change, and pressure inflection.`,
    };
  }

  const n = windowObservations.length;
  const segSize = Math.max(2, Math.floor(n / 3));
  const earlySlice = windowObservations.slice(0, segSize);
  const recentSlice = windowObservations.slice(n - segSize);

  const earlyDir = circularMeanDirectionDeg(earlySlice);
  const recentDir = circularMeanDirectionDeg(recentSlice);
  const rawShift =
    earlyDir != null && recentDir != null ? signedAngularShiftDeg(earlyDir, recentDir) : 0;
  const windShiftDeg = Math.round(rawShift);
  const absShift = Math.abs(windShiftDeg);
  const windShiftType: 'veering' | 'backing' | 'steady' =
    windShiftDeg >= 20 ? 'veering' : windShiftDeg <= -20 ? 'backing' : 'steady';

  const fromCardinal = earlyDir != null ? degreesToCardinal(earlyDir) : '—';
  const toCardinal = recentDir != null ? degreesToCardinal(recentDir) : '—';

  // Smooth dew point start vs end (average of up to 4 earliest & latest valid points)
  const validDp = windowObservations.filter((o) => o.dewPointF != null);
  let dewPointDeltaF = 0;
  if (validDp.length >= 2) {
    const k = Math.min(4, Math.max(1, Math.floor(validDp.length / 4)));
    const startAvg =
      validDp.slice(0, k).reduce((sum, o) => sum + (o.dewPointF ?? 0), 0) / k;
    const endAvg =
      validDp.slice(validDp.length - k).reduce((sum, o) => sum + (o.dewPointF ?? 0), 0) / k;
    dewPointDeltaF = endAvg - startAvg;
  }

  // Barometric fall-then-rise trough inflection & hourly rate
  const validP = windowObservations.filter((o) => o.pressureInHg > 20);
  let pressureTroughDropInHg = 0;
  let pressureReboundInHg = 0;
  let pressureRateInHgHr = 0;
  let hasFallThenRiseInflection = false;

  if (validP.length >= 3) {
    let minIdx = 0;
    let minP = validP[0].pressureInHg;
    for (let i = 1; i < validP.length; i++) {
      if (validP[i].pressureInHg < minP) {
        minP = validP[i].pressureInHg;
        minIdx = i;
      }
    }

    let preTroughMax = validP[0].pressureInHg;
    for (let i = 0; i <= minIdx; i++) {
      if (validP[i].pressureInHg > preTroughMax) {
        preTroughMax = validP[i].pressureInHg;
      }
    }

    const latestP = validP[validP.length - 1];
    pressureTroughDropInHg = minP - preTroughMax; // <= 0
    pressureReboundInHg = latestP.pressureInHg - minP; // >= 0

    // Recent hourly barometric rate over last ~1-3 hours (or available span)
    const rateLookbackMs = Math.min(stormIntervalHours(interval), 3) * 3600_000;
    const rateCutoff = latestP.timestampMs - rateLookbackMs;
    const rateRef =
      validP.find((o) => o.timestampMs >= rateCutoff) ?? validP[0];
    const dtHours = Math.max(0.25, (latestP.timestampMs - rateRef.timestampMs) / 3600_000);
    pressureRateInHgHr = (latestP.pressureInHg - rateRef.pressureInHg) / dtHours;

    hasFallThenRiseInflection =
      minIdx > 0 &&
      minIdx < validP.length - 1 &&
      pressureTroughDropInHg <= -0.025 &&
      pressureReboundInHg >= 0.020;
  }

  // Wind gust surge detection (recent peak gust vs early average gust)
  const earlyAvgGust =
    earlySlice.reduce((sum, o) => sum + o.gustMph, 0) / Math.max(1, earlySlice.length);
  const recentPeakGust = recentSlice.reduce((max, o) => Math.max(max, o.gustMph), 0);
  const recentAvgWind =
    recentSlice.reduce((sum, o) => sum + o.avgMph, 0) / Math.max(1, recentSlice.length);
  const gustSurgeMph = Math.max(0, recentPeakGust - earlyAvgGust);

  const shiftLabel =
    windShiftType === 'steady'
      ? `steady ${toCardinal}`
      : `${windShiftType} ${Math.abs(windShiftDeg)}° (${fromCardinal} → ${toCardinal})`;

  // 1. Active Storm Front: strict cold-front signature requiring a dew point drop (<= -3.0°F, never a rise),
  //    a sustained wind shift (>= 45°), a clear barometric fall-then-rise inflection (>= 0.04 inHg), and a gust surge.
  const hasSharpWindShift = absShift >= 45;
  const hasDewPointDrop = dewPointDeltaF <= -3.0;
  const hasGustSurge = recentPeakGust >= 18.0 || gustSurgeMph >= 9.0;
  const hasStrongPressureInflection =
    hasFallThenRiseInflection &&
    pressureTroughDropInHg <= -0.04 &&
    pressureReboundInHg >= 0.04;

  if (hasSharpWindShift && hasDewPointDrop && hasStrongPressureInflection && hasGustSurge) {
    const inflectionDetail = `barometric trough inflection (${pressureTroughDropInHg.toFixed(2)} then +${pressureReboundInHg.toFixed(2)} inHg)`;
    return {
      regime: FrontalRegime.ACTIVE_STORM_FRONT,
      label: 'Active Storm Front',
      windShiftDeg,
      windShiftType,
      fromCardinal,
      toCardinal,
      dewPointDeltaF,
      pressureRateInHgHr,
      pressureTroughDropInHg,
      pressureReboundInHg,
      hasFallThenRiseInflection,
      gustSurgeMph,
      summary: `Active storm front passage: wind ${shiftLabel} with gust surge to ${recentPeakGust.toFixed(0)} mph, ΔTd ${dewPointDeltaF.toFixed(1)}°F, and ${inflectionDetail}.`,
    };
  }

  // 2. Quiet / Light-Wind Frontal Shift: gentle air-mass boundary with dew point drop & wind shift without severe gusts
  const hasQuietShift =
    (absShift >= 30 && dewPointDeltaF <= -3.0) ||
    (hasFallThenRiseInflection && absShift >= 25 && dewPointDeltaF <= -2.0) ||
    (absShift >= 45 && dewPointDeltaF <= -2.0 && recentAvgWind < 10.0);

  if (hasQuietShift) {
    const inflectionNote = hasFallThenRiseInflection
      ? ` with subtle pressure trough rebound (+${pressureReboundInHg.toFixed(2)} inHg)`
      : '';
    return {
      regime: FrontalRegime.QUIET_FRONTAL_SHIFT,
      label: 'Quiet / Light-Wind Frontal Shift',
      windShiftDeg,
      windShiftType,
      fromCardinal,
      toCardinal,
      dewPointDeltaF,
      pressureRateInHgHr,
      pressureTroughDropInHg,
      pressureReboundInHg,
      hasFallThenRiseInflection,
      gustSurgeMph,
      summary: `Gentle air-mass boundary: wind ${shiftLabel}, dew point drop ${dewPointDeltaF.toFixed(1)}°F${inflectionNote} under light winds (peak ${recentPeakGust.toFixed(0)} mph).`,
    };
  }

  // 3. Approaching Front: sustained pressure fall ahead of trough
  if (pressureDelta3HrInHg <= -0.05 || pressureRateInHgHr <= -0.020) {
    return {
      regime: FrontalRegime.APPROACHING_FRONT,
      label: 'Approaching Front',
      windShiftDeg,
      windShiftType,
      fromCardinal,
      toCardinal,
      dewPointDeltaF,
      pressureRateInHgHr,
      pressureTroughDropInHg,
      pressureReboundInHg,
      hasFallThenRiseInflection,
      gustSurgeMph,
      summary: `Falling pressure (${pressureRateInHgHr.toFixed(3)} inHg/hr, 3h Δ ${pressureDelta3HrInHg.toFixed(2)} inHg) with ${shiftLabel} flow ahead of approaching boundary.`,
    };
  }

  // 4. Steady Air Mass
  return {
    regime: FrontalRegime.NONE,
    label: 'Steady Air Mass',
    windShiftDeg,
    windShiftType,
    fromCardinal,
    toCardinal,
    dewPointDeltaF,
    pressureRateInHgHr,
    pressureTroughDropInHg,
    pressureReboundInHg,
    hasFallThenRiseInflection,
    gustSurgeMph,
    summary: `No active frontal passage in ${interval} window (${shiftLabel}, ΔTd ${dewPointDeltaF >= 0 ? '+' : ''}${dewPointDeltaF.toFixed(1)}°F, ${pressureRateInHgHr >= 0 ? '+' : ''}${pressureRateInHgHr.toFixed(3)} inHg/hr).`,
  };
}

export function classifyPrecipitationPhase(params: {
  airTempF: number;
  wetBulbTempF: number;
  dewPointF: number;
  deltaTF: number;
  rainRateInHr: number;
  dewPointDelta1HrF: number;
  tempDeltaF: number;
  windowLabel: string;
  solarRadiationWm2: number;
  rainAccum12HrIn: number;
  rawAvgWindMph: number;
  isHapticPrecipOnsetActive: boolean;
  isDewPointSpreadNarrowing: boolean;
  isValleyColdPool: boolean;
  isColdAirAdvection?: boolean;
  frontalBoundary?: FrontalBoundaryAnalysis;
  windDirectionDeg: number;
  pressureDelta3HrInHg: number;
  siteCalibration?: SiteCalibrationConfig;
}): PrecipitationPhaseAnalysis {
  const {
    airTempF,
    wetBulbTempF,
    dewPointF,
    deltaTF,
    rainRateInHr,
    dewPointDelta1HrF,
    rainAccum12HrIn,
    rawAvgWindMph,
    isHapticPrecipOnsetActive,
    isDewPointSpreadNarrowing,
    isValleyColdPool,
    isColdAirAdvection = false,
    frontalBoundary,
    pressureDelta3HrInHg,
    solarRadiationWm2,
    siteCalibration = DEFAULT_SITE_CALIBRATION,
  } = params;

  const spreadF = Math.max(0, airTempF - dewPointF);
  // Espy Lifted Condensation Level (LCL) cloud base altitude in feet, clamped >= 0
  const cloudBaseFt = Math.max(0, Math.round((spreadF / 4.4) * 1000));
  const cloudBaseStatus =
    cloudBaseFt < 1000
      ? `Fog / Near Surface (Est. ${cloudBaseFt.toLocaleString()} ft)`
      : cloudBaseFt < 3000
      ? `Low Ceiling (Est. ${cloudBaseFt.toLocaleString()} ft)`
      : cloudBaseFt < 6500
      ? `Mid-Level Deck (Est. ${cloudBaseFt.toLocaleString()} ft)`
      : `Clear / High Base (Est. ${cloudBaseFt.toLocaleString()} ft)`;

  // Active haptic rain strictly suppresses "Clear Radiational Cooling" labels
  const isActivePrecip = rainRateInHr >= 0.008 || isHapticPrecipOnsetActive;

  // Evaluate live Two-Stage Valley Cold Pool directly from current telemetry + GPS relief
  const evaluated = evaluateValleyColdPoolStage({
    siteCalibration,
    solarRadiationWm2,
    sustainedWindMph: rawAvgWindMph,
    dewPointSpreadF: spreadF,
    isActiveHapticRain: isActivePrecip,
  });
  const basin = evaluated.basin;
  const valleyColdPoolStage =
    evaluated.stage !== ValleyColdPoolStage.INACTIVE
      ? evaluated.stage
      : isValleyColdPool && !isActivePrecip
      ? spreadF <= basin.effectiveDewPointSpreadF
        ? ValleyColdPoolStage.STAGE_2_SATURATION
        : ValleyColdPoolStage.STAGE_1_INVERSION
      : ValleyColdPoolStage.INACTIVE;

  const isColdPoolActive = valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE;
  const isStage2Saturation = valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION;
  const valleyColdPoolBadgeLabel =
    valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION
      ? 'Valley Cold Pool • Fog / Frost Risk'
      : valleyColdPoolStage === ValleyColdPoolStage.STAGE_1_INVERSION
      ? 'Valley Cold Pool'
      : null;

  // Basin-adjusted effective surface temperature during dry calm Valley Cold Pool drainage
  const activeBasinCoolingF = isColdPoolActive ? basin.basinCoolingOffsetF : 0;
  const activeFeelsLikeOffsetF = isColdPoolActive ? basin.feelsLikeOffsetF : 0;
  const effectiveSurfaceTempF = airTempF - activeBasinCoolingF * 0.65;

  // Determine physical cooling regime (Stage 1 replaces 'Well-Mixed Boundary Layer' with Active Valley Inversion)
  let coolingRegime: CoolingRegime;
  let coolingRegimeLabel: string;
  if (isActivePrecip) {
    // Strictly suppress false 'Clear Radiational Cooling' during active haptic rain
    coolingRegime = CoolingRegime.SATURATED_EVAPORATIVE;
    coolingRegimeLabel =
      deltaTF >= 2.0 ? 'Evaporative Precip Cooling' : 'Saturated / Evaporative Cooling';
  } else if (isStage2Saturation) {
    coolingRegime = CoolingRegime.VALLEY_COLD_POOL;
    coolingRegimeLabel = 'Valley Cold Pool • Fog / Frost Risk';
  } else if (isColdPoolActive) {
    coolingRegime = CoolingRegime.VALLEY_COLD_POOL;
    coolingRegimeLabel = 'Active Valley Inversion';
  } else if (isColdAirAdvection) {
    coolingRegime = CoolingRegime.COLD_AIR_ADVECTION;
    coolingRegimeLabel = 'Post-Frontal Cold Advection';
  } else if (solarRadiationWm2 < 25 && rawAvgWindMph <= 5.5 && spreadF <= 4.5) {
    coolingRegime = CoolingRegime.RADIATIONAL_COOLING;
    coolingRegimeLabel = 'Clear Radiational Cooling';
  } else {
    coolingRegime = CoolingRegime.MIXED_BOUNDARY;
    coolingRegimeLabel = 'Well-Mixed Boundary Layer';
  }

  // Ground Fog / Radiation Fog sensitivity (escalated in Stage 2 saturation <= 4.0°F)
  const fogRisk =
    !isActivePrecip &&
    (isStage2Saturation ||
      (rawAvgWindMph <= 5.5 &&
        solarRadiationWm2 < 120 &&
        (spreadF <= basin.fogSpreadThresholdF || cloudBaseFt < 650)));

  // Surface Hazard (Black Ice / Frost) scaled proportionally by Valley Cold Pool depth
  let surfaceHazard = SurfaceHazardRisk.NONE;
  const wetGround = rainAccum12HrIn >= 0.02 || isActivePrecip;
  if (wetGround && (airTempF <= 33.0 || (isColdPoolActive && effectiveSurfaceTempF <= 31.8))) {
    surfaceHazard = SurfaceHazardRisk.BLACK_ICE;
  } else if (
    !isActivePrecip &&
    solarRadiationWm2 < 80 &&
    rawAvgWindMph <= (basin.enabled ? basin.effectiveCalmWindMph + 0.5 : 5.5) &&
    spreadF <= (basin.enabled ? basin.effectiveDewPointSpreadF + 0.5 : 4.5) &&
    dewPointF <= 35.0 &&
    (airTempF <= basin.frostAirTempCutoffF || effectiveSurfaceTempF <= 33.5)
  ) {
    surfaceHazard = SurfaceHazardRisk.FROST;
  }

  // Effective thermal profile incorporating Valley Cold Pool offset for freezing/wintry phase risk
  const coldPoolTrappingActive =
    basin.enabled &&
    (isColdPoolActive || (airTempF <= 33.5 && rawAvgWindMph <= basin.effectiveCalmWindMph));
  const phaseAirTempF = coldPoolTrappingActive
    ? airTempF - basin.basinCoolingOffsetF * 0.35
    : airTempF;
  const phaseWetBulbF = coldPoolTrappingActive
    ? wetBulbTempF - basin.basinCoolingOffsetF * 0.25
    : wetBulbTempF;

  let potentialPhaseLabel = 'Pure Rain';
  let isWintryPotential = false;
  let isFreezingPotential = false;

  if (phaseAirTempF <= 32.0 && wetBulbTempF > 32.5 && coldPoolTrappingActive) {
    potentialPhaseLabel = 'Freezing Rain Risk';
    isWintryPotential = true;
    isFreezingPotential = true;
  } else if (phaseAirTempF <= 32.5 && phaseWetBulbF <= 31.8) {
    potentialPhaseLabel = 'Snow / Freezing Profile';
    isWintryPotential = true;
    isFreezingPotential = true;
  } else if (phaseAirTempF <= 35.5 && phaseWetBulbF <= 33.2) {
    potentialPhaseLabel = 'Wintry Mix / Sleet Risk';
    isWintryPotential = true;
    isFreezingPotential = phaseAirTempF <= 33.2;
  } else if (airTempF <= 40.5 && wetBulbTempF <= 36.5) {
    potentialPhaseLabel = 'Cold Rain';
    isWintryPotential = false;
    isFreezingPotential = false;
  } else {
    potentialPhaseLabel = 'Pure Rain';
    isWintryPotential = false;
    isFreezingPotential = false;
  }

  // Build comprehensive Phase Shift & Transition Forecast narrative
  const buildTransitionForecast = (): string => {
    const sentences: string[] = [];

    if (potentialPhaseLabel === 'Freezing Rain Risk') {
      sentences.push(
        `Sub-freezing surface pool (${airTempF.toFixed(1)}°F) trapped beneath an elevated warm nose (Tw ${wetBulbTempF.toFixed(1)}°F) creates immediate glaze / freezing rain hazard.`
      );
    } else if (potentialPhaseLabel === 'Snow / Freezing Profile') {
      sentences.push(
        `Sub-freezing column (Air ${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F) supports snow or frozen accumulation with black-ice hazard on untreated surfaces.`
      );
    } else if (potentialPhaseLabel === 'Wintry Mix / Sleet Risk') {
      sentences.push(
        `Marginal wintry profile (Air ${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F). Evaporative cooling potential (ΔT ${deltaTF.toFixed(1)}°F) can pull near-surface temperatures toward freezing during heavier bursts.`
      );
    } else if (potentialPhaseLabel === 'Cold Rain') {
      sentences.push(
        `Chilly liquid boundary layer (Air ${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F, ΔT ${deltaTF.toFixed(1)}°F). Cold rain remains favored unless stronger evaporative or nocturnal cooling develops.`
      );
    } else {
      sentences.push(
        `Warm boundary layer (Air ${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F, ΔT ${deltaTF.toFixed(1)}°F) keeps precipitation strictly pure rain with zero wintry mix or freeze risk.`
      );
    }

    if (isActivePrecip) {
      sentences.push(
        `Active haptic rain (${rainRateInHr.toFixed(2)} in/hr) places the surface in saturated / evaporative cooling mode (clear-sky radiational cooling suppressed).`
      );
    } else if (isStage2Saturation) {
      sentences.push(
        `Stage 2 Valley Cold Pool • Fog / Frost Risk ACTIVE (GPS Δz +${Math.round(basin.reliefFt)} ft, spread ${spreadF.toFixed(1)}°F ≤ ${basin.effectiveDewPointSpreadF.toFixed(1)}°F): calm nocturnal drainage is driving -${activeFeelsLikeOffsetF.toFixed(1)}°F surface cold pooling with ground fog & frost potential.`
      );
    } else if (isColdPoolActive) {
      sentences.push(
        `Stage 1 Active Valley Inversion (GPS Δz +${Math.round(basin.reliefFt)} ft / +${Math.round(basin.reliefMeters)} m): calm night winds (${rawAvgWindMph.toFixed(1)} mph) are pooling dense cold air in the basin (-${activeFeelsLikeOffsetF.toFixed(1)}°F microclimate offset). Escalates to Fog/Frost Risk if spread drops ≤ ${basin.effectiveDewPointSpreadF.toFixed(1)}°F.`
      );
    } else if (basin.enabled) {
      sentences.push(
        `Valley Cold Pool armed (GPS Δz +${Math.round(basin.reliefFt)} ft relief) — activates automatically after dusk (< 25 W/m²) when winds drop ≤ ${basin.effectiveCalmWindMph.toFixed(1)} mph.`
      );
    } else if (fogRisk) {
      sentences.push(
        `Narrow dew point spread (${spreadF.toFixed(1)}°F, LCL Est. ${cloudBaseFt.toLocaleString()} ft) favors shallow radiation fog.`
      );
    }

    if (isDewPointSpreadNarrowing) {
      sentences.push(
        `Dew point spread is narrowing (1h ΔTd ${dewPointDelta1HrF >= 0 ? '+' : ''}${dewPointDelta1HrF.toFixed(1)}°F), signaling boundary-layer moistening.`
      );
    }

    if (frontalBoundary && frontalBoundary.regime !== FrontalRegime.NONE) {
      sentences.push(frontalBoundary.summary);
    }

    if (surfaceHazard !== SurfaceHazardRisk.NONE) {
      sentences.push(
        `${surfaceHazardCompactLabel(surfaceHazard)} advisory active for roads and exposed surfaces.`
      );
    }

    return sentences.join(' ');
  };

  const transitionForecast = buildTransitionForecast();

  // DRY STATE
  if (!isActivePrecip) {
    const rationale =
      surfaceHazard === SurfaceHazardRisk.BLACK_ICE
        ? `Sub-freezing surface (${airTempF.toFixed(1)}°F) over recent moisture (${rainAccum12HrIn.toFixed(2)} in / 12h)`
        : surfaceHazard === SurfaceHazardRisk.FROST
        ? isColdPoolActive
          ? `Valley Cold Pool • Fog / Frost Risk (Δz ${Math.round(basin.reliefFt)} ft · T ${airTempF.toFixed(1)}°F, Td ${dewPointF.toFixed(1)}°F)`
          : `Clear radiational cooling (T ${airTempF.toFixed(1)}°F, Td ${dewPointF.toFixed(1)}°F) supports surface frost`
        : isStage2Saturation
        ? `Valley Cold Pool • Fog / Frost Risk (Δz ${Math.round(basin.reliefFt)} ft · Spread ${spreadF.toFixed(1)}°F)`
        : isColdPoolActive
        ? `Active Valley Inversion (Δz ${Math.round(basin.reliefFt)} ft · Calm ${rawAvgWindMph.toFixed(1)} mph · Spread ${spreadF.toFixed(1)}°F)`
        : fogRisk
        ? `${coolingRegimeLabel} · Spread ${spreadF.toFixed(1)}°F supports ground fog`
        : pressureDelta3HrInHg <= -0.06
        ? `Falling pressure (${pressureDelta3HrInHg.toFixed(2)} inHg / 3h) — dry ahead of approaching front`
        : `${coolingRegimeLabel} · Dew point spread ${spreadF.toFixed(1)}°F`;

    return {
      activePhase: PrecipitationPhase.DRY,
      label: 'Dry',
      shortLabel: 'DRY',
      potentialPhaseLabel,
      isWintryPotential,
      isFreezingPotential,
      coolingRegime,
      coolingRegimeLabel,
      valleyColdPoolStage,
      valleyColdPoolBadgeLabel,
      dewPointSpreadF: spreadF,
      fogRisk,
      basinReliefFt: basin.reliefFt,
      basinCoolingOffsetF: activeBasinCoolingF,
      valleyFeelsLikeOffsetF: activeFeelsLikeOffsetF,
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard,
      rationale,
      transitionForecast,
    };
  }

  // ACTIVE PRECIPITATION PHASE CLASSIFICATION
  const baseFields = {
    potentialPhaseLabel,
    isWintryPotential,
    isFreezingPotential,
    coolingRegime,
    coolingRegimeLabel,
    valleyColdPoolStage: ValleyColdPoolStage.INACTIVE,
    valleyColdPoolBadgeLabel: null,
    dewPointSpreadF: spreadF,
    fogRisk: false,
    basinReliefFt: basin.reliefFt,
    basinCoolingOffsetF: 0,
    valleyFeelsLikeOffsetF: 0,
    cloudBaseStatus,
    cloudBaseFt,
    transitionForecast,
  };

  if (phaseAirTempF <= 32.0 && wetBulbTempF > 32.5 && coldPoolTrappingActive) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.FREEZING_RAIN,
      label: 'Freezing Rain',
      shortLabel: 'FZRA',
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Valley Cold Pool (Δz ${Math.round(basin.reliefFt)} ft) trapping sub-freezing surface air (${airTempF.toFixed(1)}°F) beneath warm nose (Tw ${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  if (phaseAirTempF <= 32.2 && phaseWetBulbF <= 31.8) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.SNOW,
      label: 'Snow',
      shortLabel: 'SNOW',
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Sub-freezing column (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F · Saturated cooling)`,
    };
  }

  if (phaseAirTempF <= 33.5 && phaseWetBulbF <= 32.2) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.SLEET,
      label: 'Sleet / Pellets',
      shortLabel: 'SLEET',
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Near-freezing surface (${airTempF.toFixed(1)}°F) with freezing wet-bulb (${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  if (phaseAirTempF <= 36.5 && phaseWetBulbF <= 34.0) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.WINTRY_MIX,
      label: 'Wintry Mix',
      shortLabel: 'MIX',
      surfaceHazard,
      rationale: `Marginal boundary layer (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F · Evaporative ΔT ${deltaTF.toFixed(1)}°F)`,
    };
  }

  if (airTempF <= 41.0) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.COLD_RAIN,
      label: 'Cold Rain',
      shortLabel: 'COLD RAIN',
      surfaceHazard,
      rationale: `Saturated / evaporative cooling with chilly liquid rain (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  return {
    ...baseFields,
    activePhase: PrecipitationPhase.RAIN,
    label: 'Pure Rain',
    shortLabel: 'RAIN',
    surfaceHazard,
    rationale: `Active haptic rain (${rainRateInHr.toFixed(2)} in/hr · Saturated / Evaporative Cooling · Tw ${wetBulbTempF.toFixed(1)}°F)`,
  };
}

export function resolveStormConditionLevel(params: {
  gustTriggered: boolean;
  lightningTriggered: boolean;
  pressureFallWatchActive: boolean;
  phaseAnalysis: PrecipitationPhaseAnalysis;
  liveRainRateInHr: number;
  isHapticPrecipOnsetActive: boolean;
  frontalRegime?: FrontalRegime;
}): StormConditionLevel {
  const {
    gustTriggered,
    lightningTriggered,
    pressureFallWatchActive,
    phaseAnalysis,
    liveRainRateInHr,
    isHapticPrecipOnsetActive,
    frontalRegime = FrontalRegime.NONE,
  } = params;

  if (
    gustTriggered ||
    lightningTriggered ||
    phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN ||
    phaseAnalysis.surfaceHazard === SurfaceHazardRisk.BLACK_ICE
  ) {
    return StormConditionLevel.WARNING;
  }

  if (
    pressureFallWatchActive ||
    frontalRegime === FrontalRegime.ACTIVE_STORM_FRONT ||
    liveRainRateInHr >= 0.01 ||
    isHapticPrecipOnsetActive ||
    phaseAnalysis.surfaceHazard === SurfaceHazardRisk.FROST ||
    phaseAnalysis.fogRisk
  ) {
    return StormConditionLevel.WATCH;
  }

  return StormConditionLevel.QUIET;
}

export function stormIntervalHours(interval: StormInterval): number {
  switch (interval) {
    case StormInterval.ONE_HOUR:
      return 1;
    case StormInterval.THREE_HOURS:
      return 3;
    case StormInterval.SIX_HOURS:
      return 6;
    case StormInterval.TWELVE_HOURS:
      return 12;
    case StormInterval.TWENTY_FOUR_HOURS:
      return 24;
  }
}

export function buildStormSummary(params: {
  allObservations24h: StormObservation[];
  interval: StormInterval;
  siteCalibration?: SiteCalibrationConfig;
  recentStrikes: LightningStrikeEvent[];
  lastPrecipOnsetMs: number | null;
  nowMs?: number;
}): StormTelemetrySummary {
  const {
    allObservations24h,
    interval,
    siteCalibration = DEFAULT_SITE_CALIBRATION,
    recentStrikes,
    lastPrecipOnsetMs,
    nowMs = Date.now(),
  } = params;

  const windowMs = stormIntervalHours(interval) * 3600_000;
  const cutoffMs = nowMs - windowMs;
  const obs12hCutoffMs = nowMs - 12 * 3600_000;

  const filtered = allObservations24h.filter((o) => o.timestampMs >= cutoffMs);
  const obs12h = allObservations24h.filter((o) => o.timestampMs >= obs12hCutoffMs);

  let committedPeakGustMph = 0;
  let peakGustDirectionDeg = 0;
  let sumAvg = 0;
  let rainAccumIn = 0;
  let calibratedRainAccumBaseIn = 0;
  let lightningStrikeCount = 0;
  let closestStrikeMi: number | null = null;

  const windPoints: HistoryPoint[] = filtered.map((o) => {
    if (o.gustMph > committedPeakGustMph) {
      committedPeakGustMph = o.gustMph;
      peakGustDirectionDeg = o.directionDeg;
    }
    sumAvg += o.avgMph;
    rainAccumIn += o.rainIntervalIn;
    const calBase = calibrateRainIncrementBase(o.rainIntervalIn, o.rainRateInHr);
    calibratedRainAccumBaseIn += calBase;
    if (o.lightningCount > 0) {
      lightningStrikeCount += o.lightningCount;
      if (o.lightningAvgDistanceMi != null && o.lightningAvgDistanceMi > 0) {
        if (closestStrikeMi === null || o.lightningAvgDistanceMi < closestStrikeMi) {
          closestStrikeMi = o.lightningAvgDistanceMi;
        }
      }
    }
    return {
      timestampMs: o.timestampMs,
      avgMph: o.avgMph,
      lullMph: o.lullMph,
      gustMph: o.gustMph,
      directionDeg: o.directionDeg,
      rawRainIn: o.rainIntervalIn,
      calibratedRainBaseIn: calBase,
      pressureInHg: o.pressureInHg > 0 ? o.pressureInHg : null,
      dewPointF: o.dewPointF,
    };
  });

  // Merge live WebSocket lightning strikes with historical REST obs_st lightning intervals
  const liveStrikesInWindow = recentStrikes.filter((s) => s.timestampMs >= cutoffMs);
  const mergedStrikes: LightningStrikeEvent[] = [...liveStrikesInWindow];

  for (const o of filtered) {
    if (o.lightningCount > 0 && o.lightningAvgDistanceMi != null && o.lightningAvgDistanceMi > 0) {
      // Avoid duplicating if a live evt_strike already exists within +/- 65s of this 1-min obs_st bucket
      const hasMatchingLive = liveStrikesInWindow.some(
        (s) => Math.abs(s.timestampMs - o.timestampMs) <= 65_000
      );
      if (!hasMatchingLive) {
        mergedStrikes.push({
          timestampMs: o.timestampMs,
          distanceMi: o.lightningAvgDistanceMi,
          energy: 0,
        });
      }
    }
  }

  mergedStrikes.sort((a, b) => a.timestampMs - b.timestampMs);
  for (const s of mergedStrikes) {
    if (closestStrikeMi === null || s.distanceMi < closestStrikeMi) {
      closestStrikeMi = s.distanceMi;
    }
  }
  const totalStrikes = Math.max(lightningStrikeCount, mergedStrikes.length);

  const rainAccum12HrIn = obs12h.reduce((acc, o) => acc + o.rainIntervalIn, 0);
  const latest = filtered[filtered.length - 1] ?? allObservations24h[allObservations24h.length - 1];
  const earliest = filtered[0];

  // Live rain rate from last 5 minutes of raw obs_st[12] observations
  const fiveMinCutoff = nowMs - 5 * 60_000;
  const recentRainObs = allObservations24h.filter((o) => o.timestampMs >= fiveMinCutoff);
  const liveRainRateInHr =
    recentRainObs.length > 0
      ? recentRainObs.reduce((acc, o) => acc + o.rainRateInHr, 0) / recentRainObs.length
      : latest?.rainRateInHr ?? 0;

  const isHapticPrecipOnsetActive =
    lastPrecipOnsetMs !== null && nowMs - lastPrecipOnsetMs <= 10 * 60_000;
  const isActiveHapticRain = liveRainRateInHr >= 0.008 || isHapticPrecipOnsetActive;

  // 3-hour pressure delta
  const threeHrAgo = nowMs - 3 * 3600_000;
  const obs3hRef = allObservations24h.find(
    (o) => o.timestampMs >= threeHrAgo - 15 * 60_000 && o.pressureInHg > 20
  );
  const pressureDelta3HrInHg =
    latest && latest.pressureInHg > 20 && obs3hRef && obs3hRef.pressureInHg > 20
      ? latest.pressureInHg - obs3hRef.pressureInHg
      : 0;

  // Temp delta over selected interval
  const tempDeltaF =
    latest?.airTempF != null && earliest?.airTempF != null
      ? latest.airTempF - earliest.airTempF
      : 0;

  // Dew point 1h delta & narrowing check
  const oneHrAgo = nowMs - 3600_000;
  const obs1hRef = allObservations24h.find(
    (o) => o.timestampMs >= oneHrAgo - 10 * 60_000 && o.dewPointF != null
  );
  const dewPointDelta1HrF =
    latest?.dewPointF != null && obs1hRef?.dewPointF != null
      ? latest.dewPointF - obs1hRef.dewPointF
      : 0;

  const currentSpread =
    latest?.airTempF != null && latest?.dewPointF != null ? latest.airTempF - latest.dewPointF : 20;
  const prevSpread =
    obs1hRef?.airTempF != null && obs1hRef?.dewPointF != null
      ? obs1hRef.airTempF - obs1hRef.dewPointF
      : currentSpread;
  const isDewPointSpreadNarrowing = currentSpread <= 6.0 && prevSpread - currentSpread >= 1.5;

  // Multi-window Cold Front & Air-Mass Boundary Detector
  const frontalBoundary = analyzeFrontalBoundary({
    windowObservations: filtered,
    interval,
    pressureDelta3HrInHg,
  });

  // Two-Stage Valley Cold Pool evaluation (Stage 1: night/twilight <25 W/m² & calm <=5.5 mph regardless of spread;
  // Stage 2: Stage 1 + spread <= 4.0°F; strictly suppressed during active haptic rain)
  const coldPoolEval =
    latest != null
      ? evaluateValleyColdPoolStage({
          siteCalibration,
          solarRadiationWm2: latest.solarRadiationWm2 ?? 0,
          sustainedWindMph: latest.avgMph,
          dewPointSpreadF: currentSpread,
          isActiveHapticRain,
        })
      : { stage: ValleyColdPoolStage.INACTIVE, basin: computeValleyBasinSensitivity(siteCalibration) };

  const valleyColdPoolStage = coldPoolEval.stage;
  const isValleyColdPool = valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE;

  // Cold Air Advection detection (falling temp + brisk wind + rising pressure OR active post-frontal drop)
  const isColdAirAdvection =
    (tempDeltaF <= -4.0 && (latest?.avgMph ?? 0) >= 8.0 && pressureDelta3HrInHg >= 0.03) ||
    (frontalBoundary.regime === FrontalRegime.ACTIVE_STORM_FRONT && tempDeltaF <= -3.0);

  return {
    interval,
    windPoints,
    observations: filtered,
    committedPeakGustMph,
    peakGustDirectionDeg,
    avgWindMph: filtered.length > 0 ? sumAvg / filtered.length : 0,
    liveRainRateInHr,
    rainAccumIn,
    rainAccum12HrIn,
    calibratedRainAccumBaseIn,
    pressureDelta3HrInHg,
    tempDeltaF,
    dewPointDelta1HrF,
    dewPointDeltaWindowF: frontalBoundary.dewPointDeltaF,
    isHapticPrecipOnsetActive,
    isActiveHapticRain,
    isDewPointSpreadNarrowing,
    isValleyColdPool,
    valleyColdPoolStage,
    valleyBasinCoolingOffsetF: isValleyColdPool ? coldPoolEval.basin.basinCoolingOffsetF : 0,
    valleyFeelsLikeOffsetF: isValleyColdPool ? coldPoolEval.basin.feelsLikeOffsetF : 0,
    isColdAirAdvection,
    frontalBoundary,
    hasConfirmedLightning: totalStrikes > 0 && closestStrikeMi !== null,
    lightningStrikeCount: totalStrikes,
    closestStrikeMi,
    recentStrikes: mergedStrikes,
  };
}

export type LightningTrajectoryKind = 'Approaching' | 'Overhead' | 'Departing' | 'Standby';

export interface LightningTrajectoryAnalysis {
  status: LightningTrajectoryKind;
  detail: string;
  deltaMi: number | null;
}

/**
 * Classifies lightning storm cell movement from chronological strike distances.
 */
export function analyzeLightningTrajectory(
  strikes: LightningStrikeEvent[],
  alertDistanceMi = 10
): LightningTrajectoryAnalysis {
  if (strikes.length === 0) {
    return {
      status: 'Standby',
      detail: 'No confirmed strikes in active window',
      deltaMi: null,
    };
  }

  const ordered = [...strikes].sort((a, b) => a.timestampMs - b.timestampMs);
  const latest = ordered[ordered.length - 1];

  if (ordered.length === 1) {
    if (latest.distanceMi <= Math.min(6, alertDistanceMi)) {
      return {
        status: 'Overhead',
        detail: `Single strike confirmed at ${latest.distanceMi.toFixed(1)} mi`,
        deltaMi: null,
      };
    }
    return {
      status: latest.distanceMi <= alertDistanceMi ? 'Approaching' : 'Departing',
      detail: `Latest strike detected at ${latest.distanceMi.toFixed(1)} mi`,
      deltaMi: null,
    };
  }

  const recentCount = Math.min(3, Math.max(1, Math.floor(ordered.length / 2)));
  const recentSlice = ordered.slice(-recentCount);
  const earlierSlice = ordered.slice(0, ordered.length - recentCount);

  const recentAvgMi =
    recentSlice.reduce((sum, s) => sum + s.distanceMi, 0) / recentSlice.length;
  const earlierAvgMi =
    earlierSlice.reduce((sum, s) => sum + s.distanceMi, 0) / earlierSlice.length;
  const deltaMi = recentAvgMi - earlierAvgMi;

  if (latest.distanceMi <= 5.5 || recentAvgMi <= 6.0) {
    return {
      status: 'Overhead',
      detail: `Active core within ${Math.min(latest.distanceMi, recentAvgMi).toFixed(1)} mi`,
      deltaMi,
    };
  }

  if (deltaMi <= -0.8) {
    return {
      status: 'Approaching',
      detail: `Closing ${Math.abs(deltaMi).toFixed(1)} mi (${earlierAvgMi.toFixed(1)} → ${recentAvgMi.toFixed(1)} mi)`,
      deltaMi,
    };
  }

  if (deltaMi >= 0.8) {
    return {
      status: 'Departing',
      detail: `Receding +${deltaMi.toFixed(1)} mi (${earlierAvgMi.toFixed(1)} → ${recentAvgMi.toFixed(1)} mi)`,
      deltaMi,
    };
  }

  return {
    status: recentAvgMi <= alertDistanceMi ? 'Overhead' : 'Departing',
    detail: `Steady range around ${recentAvgMi.toFixed(1)} mi`,
    deltaMi,
  };
}

const DIST_BUCKETS = [
  { label: '0–5', minMph: 0, maxMph: 5 },
  { label: '5–10', minMph: 5, maxMph: 10 },
  { label: '10–15', minMph: 10, maxMph: 15 },
  { label: '15–20', minMph: 15, maxMph: 20 },
  { label: '20–30', minMph: 20, maxMph: 30 },
  { label: '30+', minMph: 30, maxMph: 999 },
];

export function computeWindDistribution(speedsMph: number[]): DistributionBin[] {
  const counts = DIST_BUCKETS.map(() => 0);
  for (const s of speedsMph) {
    const safe = Math.max(0, s);
    for (let i = 0; i < DIST_BUCKETS.length; i++) {
      const b = DIST_BUCKETS[i];
      if (safe >= b.minMph && (i === DIST_BUCKETS.length - 1 || safe < b.maxMph)) {
        counts[i]++;
        break;
      }
    }
  }
  const total = Math.max(1, speedsMph.length);
  return DIST_BUCKETS.map((b, i) => ({
    label: b.label,
    minMph: b.minMph,
    maxMph: b.maxMph,
    count: counts[i],
    pct: (counts[i] / total) * 100,
  }));
}
