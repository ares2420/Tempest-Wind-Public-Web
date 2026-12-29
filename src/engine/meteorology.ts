import {
  ApproachingSystemAnalysis,
  BatteryHealthStatus,
  BoundaryLayerState,
  CompassSector8,
  CoolingRegime,
  DEFAULT_SITE_CALIBRATION,
  DistributionBin,
  DownslopeWarmingAnalysis,
  EMPTY_APPROACHING_SYSTEM,
  EMPTY_DOWNSLOPE_WARMING,
  EMPTY_FRONTAL_BOUNDARY,
  EMPTY_GUSTY_CONDITIONS,
  EMPTY_LAKE_EFFECT_SNOW,
  EMPTY_SEA_LAKE_BREEZE,
  EMPTY_SEVERE_CONVECTIVE,
  EMPTY_SQUALL_LINE,
  EMPTY_STORM_LIFECYCLE,
  EMPTY_TROPICAL_STORM_WATCH,
  EMPTY_WMO_PRESSURE_TENDENCY,
  FeelsLikeMode,
  FrontalBoundaryAnalysis,
  FrontalRegime,
  GustyConditionsAnalysis,
  HistoryPoint,
  LakeEffectSnowAnalysis,
  LightningStrikeEvent,
  PrecipitationPhase,
  PrecipitationPhaseAnalysis,
  RapidWindGustSpike,
  Rolling1hPeakGustSummary,
  SeaLakeBreezeAnalysis,
  SECTOR_CENTER_DEG,
  SevereConvectiveAnalysis,
  SiteCalibrationConfig,
  SkyCoverEstimate,
  SquallLineAnalysis,
  StormConditionLevel,
  StormInterval,
  StormObservation,
  StormSystemLifecycleAnalysis,
  StormSystemLifecycleStage,
  StormTelemetrySummary,
  SurfaceHazardRisk,
  SynopticPressureRegime,
  UpperAirColumnData,
  ThermalComfortIndex,
  ThermalComfortMode,
  TropicalStormWatchAnalysis,
  ValleyColdPoolStage,
  WmoPressureTendency,
} from './types';
import {
  calibrateRainIncrementBase,
  estimateOpenTerrainWind,
  getOpenWaterSectors,
  sectorFromDegrees,
} from './calibration';
import { celsiusToFahrenheit, clamp, degreesToCardinal, fahrenheitToCelsius } from './units';

const METERS_TO_FEET = 3.28084;
const VALLEY_STAGE1_SOLAR_MAX_WM2 = 25.0;
const VALLEY_STAGE1_CALM_WIND_MIN_MPH = 5.5;
const VALLEY_STAGE2_SPREAD_MAX_F = 4.0;

/**
 * Extended Barometer Sanity Range (27.20 inHg – 31.20 inHg / ~921 mb – 1057 mb)
 * Allows extreme tropical cyclones & intense mid-latitude bomb cyclones without filtering out
 * valid low-pressure plunges while rejecting corrupt sensor spikes.
 */
export const MIN_VALID_BAROMETER_INHG = 27.20;
export const MAX_VALID_BAROMETER_INHG = 31.20;

export function isValidBarometerInHg(pressureInHg: number | null | undefined): boolean {
  return (
    typeof pressureInHg === 'number' &&
    Number.isFinite(pressureInHg) &&
    pressureInHg >= MIN_VALID_BAROMETER_INHG &&
    pressureInHg <= MAX_VALID_BAROMETER_INHG
  );
}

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

export function boundaryLayerLabelForState(state: BoundaryLayerState): string {
  switch (state) {
    case BoundaryLayerState.SATURATED_FOG_LAYER:
      return 'Saturated / Fog Layer';
    case BoundaryLayerState.SURFACE_COLD_POOL_INVERSION:
      return 'Surface Cold-Pool Inversion';
    case BoundaryLayerState.CAPPED_STABLE_LAYER:
      return 'Capped / Stable Layer';
    case BoundaryLayerState.WELL_MIXED_BOUNDARY_LAYER:
      return 'Well-Mixed Boundary Layer';
  }
}

export function isFrontalPassageRegime(regime: FrontalRegime): boolean {
  return (
    regime !== FrontalRegime.NONE &&
    regime !== FrontalRegime.APPROACHING_SYSTEM &&
    regime !== FrontalRegime.RIDGE_RETURN_FLOW
  );
}

export function formatPrecipTypeBannerLabel(phaseAnalysis: PrecipitationPhaseAnalysis): string {
  switch (phaseAnalysis.activePhase) {
    case PrecipitationPhase.RAIN:
      return 'Rain';
    case PrecipitationPhase.COLD_RAIN:
      return phaseAnalysis.label === 'Cold Rain / Brief Graupel'
        ? 'Cold Rain / Brief Graupel'
        : 'Cold Rain';
    case PrecipitationPhase.WINTRY_MIX:
      return 'Wintry Mix';
    case PrecipitationPhase.SLEET:
      return 'Sleet';
    case PrecipitationPhase.SNOW:
      return 'Snow';
    case PrecipitationPhase.FREEZING_RAIN:
      return 'Freezing Rain / Glaze';
    case PrecipitationPhase.DRY:
    default: {
      const pot = phaseAnalysis.potentialPhaseLabel;
      if (pot === 'Pure Rain') return 'Rain';
      if (pot === 'Snow / Freezing Profile') return 'Snow';
      if (pot.startsWith('Wintry Mix')) return 'Wintry Mix';
      return pot || 'Rain';
    }
  }
}

export interface SynopticPressureRegimeResult {
  regime: SynopticPressureRegime;
  label: string | null;
}

export function resolveSynopticPressureRegime(params: {
  pressureInHg: number;
  pressureDelta3HrInHg: number;
  hasActiveStormAlert: boolean;
  approachingSystemActive?: boolean;
}): SynopticPressureRegimeResult {
  const {
    pressureInHg,
    pressureDelta3HrInHg,
    hasActiveStormAlert,
    approachingSystemActive = false,
  } = params;

  if (!isValidBarometerInHg(pressureInHg)) {
    return { regime: SynopticPressureRegime.NEUTRAL, label: null };
  }

  // High Pressure Relaxing (> 30.05 inHg with gentle fall -0.03 to -0.11 inHg/3h, informational)
  if (
    pressureInHg > 30.05 &&
    pressureDelta3HrInHg <= -0.03 &&
    pressureDelta3HrInHg > -0.12 &&
    !approachingSystemActive
  ) {
    return {
      regime: SynopticPressureRegime.HIGH_PRESSURE_RELAXING,
      label: 'High Pressure Relaxing',
    };
  }

  // High-Pressure Ridge (>= 30.15 inHg steady or rising)
  if (pressureInHg >= 30.15 && pressureDelta3HrInHg > -0.03 && !approachingSystemActive) {
    return {
      regime: SynopticPressureRegime.HIGH_PRESSURE_RIDGE,
      label: 'High-Pressure Ridge',
    };
  }

  // Broad Low / Synoptic Trough (<= 29.95 inHg without active storm alert)
  if (pressureInHg <= 29.95 && !hasActiveStormAlert) {
    return {
      regime: SynopticPressureRegime.BROAD_LOW_TROUGH,
      label: 'Broad Low / Trough',
    };
  }

  return { regime: SynopticPressureRegime.NEUTRAL, label: null };
}

/**
 * Winter-aware clear-sky solar cover estimator using Spencer solar declination,
 * Equation of Time, Earth–Sun perihelion eccentricity, Kasten–Young optical air mass
 * (with elevation scaling), and Meinel transmittance so low-angle winter sun never
 * produces false Overcast readings.
 */
export function estimateSkyCover(params: {
  solarRadiationWm2: number;
  cloudBaseStatus?: string;
  timestampMs: number;
  latitudeDeg: number | null;
  longitudeDeg: number | null;
  timezoneId?: string;
  elevationMeters?: number | null;
}): SkyCoverEstimate {
  const { solarRadiationWm2, timestampMs, latitudeDeg, longitudeDeg, elevationMeters } = params;
  const date = new Date(timestampMs > 0 ? timestampMs : Date.now());
  const lat = latitudeDeg ?? 40.0;
  const lon = longitudeDeg ?? -75.0;

  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.max(1, Math.floor((date.getTime() - startOfYear) / 86_400_000));
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;

  // Spencer (1971) fractional year, solar declination, and Equation of Time
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);
  const eqTimeMin =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const declRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const trueSolarMin = (((utcHours * 60 + eqTimeMin + 4 * lon) % 1440) + 1440) % 1440;
  const hourAngleRad = ((trueSolarMin / 4 - 180) * Math.PI) / 180;
  const latRad = (lat * Math.PI) / 180;
  const sinElev =
    Math.sin(latRad) * Math.sin(declRad) +
    Math.cos(latRad) * Math.cos(declRad) * Math.cos(hourAngleRad);
  const elevDeg = (Math.asin(clamp(sinElev, -1, 1)) * 180) / Math.PI;

  // Astronomical night or low-horizon winter twilight guard
  if (elevDeg <= 0 || (elevDeg < 4.5 && solarRadiationWm2 < 15)) {
    return {
      label: 'Night',
      clearSkyRatio: null,
      isNight: true,
      solarElevationDeg: elevDeg,
      clearSkyWm2: 0,
    };
  }
  if (elevDeg < 7.5 && solarRadiationWm2 < 25) {
    return {
      label: 'Twilight',
      clearSkyRatio: null,
      isNight: true,
      solarElevationDeg: elevDeg,
      clearSkyWm2: 0,
    };
  }

  // Earth–Sun perihelion/aphelion eccentricity factor (winter perihelion +3.3%)
  const i0 = 1361 * (1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365));
  const safeSin = Math.max(0.035, sinElev);
  // Kasten & Young (1989) optical air mass adjusted for station elevation
  const elevM = Math.max(0, elevationMeters ?? 0);
  const airMass =
    (1 / (safeSin + 0.50572 * Math.pow(Math.max(0.5, elevDeg + 6.07995), -1.6364))) *
    Math.exp(-elevM / 8434);
  // Meinel clear-sky atmospheric transmittance + clear-sky diffuse component (~8%)
  const transmittance = Math.pow(0.7, Math.pow(Math.max(0.5, airMass), 0.678));
  // Low-angle winter pyranometer cosine & horizon attenuation guard (< 15° sun)
  const lowAngleFactor = elevDeg < 15 ? 0.88 + (elevDeg / 15) * 0.12 : 1.0;
  const clearSkyWm2 = Math.max(18, i0 * safeSin * transmittance * 1.08 * lowAngleFactor);

  const ratio = clamp(solarRadiationWm2 / clearSkyWm2, 0, 1.0);
  let label = 'Clear';
  if (ratio < 0.45) label = 'Overcast';
  else if (ratio < 0.62) label = 'Mostly Cloudy';
  else if (ratio < 0.70) label = 'Partly Cloudy';
  else if (ratio < 0.85) label = 'Mostly Clear';

  return {
    label,
    clearSkyRatio: ratio,
    isNight: false,
    solarElevationDeg: elevDeg,
    clearSkyWm2,
  };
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

function normalizeDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function isAngleInSector(deg: number, startDeg: number, endDeg: number): boolean {
  const d = normalizeDeg360(deg);
  const s = normalizeDeg360(startDeg);
  const e = normalizeDeg360(endDeg);
  if (s <= e) return d >= s && d <= e;
  return d >= s || d <= e;
}

function resolveLocalHourDecimal(timestampMs: number, timezoneId?: string): number {
  const date = new Date(timestampMs > 0 ? timestampMs : Date.now());
  if (timezoneId && timezoneId.trim().length > 0) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezoneId,
        hour: 'numeric',
        minute: 'numeric',
        hour12: false,
      }).formatToParts(date);
      const h = Number(parts.find((p) => p.type === 'hour')?.value ?? NaN);
      const m = Number(parts.find((p) => p.type === 'minute')?.value ?? NaN);
      if (Number.isFinite(h) && Number.isFinite(m)) {
        return (h % 24) + m / 60;
      }
    } catch {
      // Fallback to browser local time
    }
  }
  return date.getHours() + date.getMinutes() / 60;
}

/**
 * Computes continuous overcast minutes (< 45% clear-sky solar) ending at the latest observation,
 * ignoring brief tree/roof shadows shorter than 15 minutes.
 */
function computeContinuousOvercastMinutes(params: {
  allObservations24h: StormObservation[];
  latitudeDeg: number | null;
  longitudeDeg: number | null;
  elevationMeters: number | null;
  timezoneId?: string;
}): number {
  const { allObservations24h, latitudeDeg, longitudeDeg, elevationMeters, timezoneId } = params;
  if (allObservations24h.length < 2) return 0;

  const latest = allObservations24h[allObservations24h.length - 1];
  const lookbackCutoff = latest.timestampMs - 90 * 60_000;
  let overcastStartMs: number | null = null;
  let consecutiveOvercastSamples = 0;

  for (let i = allObservations24h.length - 1; i >= 0; i--) {
    const o = allObservations24h[i];
    if (o.timestampMs < lookbackCutoff) break;
    if (o.solarRadiationWm2 == null) continue;
    const sky = estimateSkyCover({
      solarRadiationWm2: o.solarRadiationWm2,
      timestampMs: o.timestampMs,
      latitudeDeg,
      longitudeDeg,
      timezoneId,
      elevationMeters,
    });
    if (sky.isNight || sky.clearSkyRatio == null) {
      break;
    }
    if (sky.clearSkyRatio < 0.45) {
      overcastStartMs = o.timestampMs;
      consecutiveOvercastSamples++;
    } else {
      break;
    }
  }

  if (overcastStartMs == null || consecutiveOvercastSamples < 2) return 0;
  return Math.max(0, (latest.timestampMs - overcastStartMs) / 60_000);
}

/**
 * Refined System & Pressure Watch (Approaching System):
 * - Standard Trigger: Pressure <= 30.05 inHg AND 3-hr fall <= -0.05 inHg/3h (with 1-hr fall <= -0.02 inHg/1h),
 *   suppressing clear-sky afternoon barometric tides.
 * - Rapid-Drop Override (No Missed Storms): Regardless of starting pressure, ALWAYS triggers immediately
 *   if 3-hr fall <= -0.12 inHg/3h OR 1-hr fall <= -0.05 inHg/1h (only uses "steep barometric drop" here).
 * - High Pressure Relaxing (informational): Pressure > 30.05 inHg with gentle fall (-0.03 to -0.11 inHg/3h)
 *   does NOT trigger Approaching System.
 */
export function evaluateApproachingSystem(params: {
  pressureInHg?: number;
  pressureDelta3HrInHg: number;
  pressureDelta1HrInHg: number;
  dewPointSpreadF: number;
  cloudBaseFt: number;
  overcastContinuousMinutes: number;
  skyCover: SkyCoverEstimate;
  timestampMs: number;
  timezoneId?: string;
  hasMeasurableRain2Hr?: boolean;
}): ApproachingSystemAnalysis {
  const {
    pressureInHg,
    pressureDelta3HrInHg,
    pressureDelta1HrInHg,
    dewPointSpreadF,
    cloudBaseFt,
    overcastContinuousMinutes,
    skyCover,
    timestampMs,
    timezoneId,
    hasMeasurableRain2Hr = false,
  } = params;

  // Stage 1 triggers strictly before measurable rain reaches the station (0.00 in raw haptic rain in past 2h)
  if (hasMeasurableRain2Hr) {
    return {
      ...EMPTY_APPROACHING_SYSTEM,
      pressureDelta3HrInHg,
      pressureDelta1HrInHg,
      summary: 'Measurable rain recorded within the past 2 hours — pre-storm Approaching System suppressed.',
    };
  }

  const hasMoistureOrStratus = dewPointSpreadF <= 5.0 || cloudBaseFt < 2000;
  const hasSustainedOvercast = overcastContinuousMinutes >= 15;
  const isRapidDrop = pressureDelta3HrInHg <= -0.12 || pressureDelta1HrInHg <= -0.05;

  // Rapid-Drop Override (No Missed Storms): ALWAYS trigger regardless of starting pressure
  if (isRapidDrop) {
    const reasons: string[] = ['steep barometric drop'];
    if (hasMoistureOrStratus) {
      reasons.push(
        dewPointSpreadF <= 5.0
          ? `moistening spread ${dewPointSpreadF.toFixed(1)}°F`
          : `low stratus (Est. ${cloudBaseFt.toLocaleString()} ft)`
      );
    }
    if (hasSustainedOvercast) {
      reasons.push(`overcast Est. ${cloudBaseFt.toLocaleString()} ft`);
    }
    const triggerReason = reasons.join(' • ');
    return {
      active: true,
      blockedBySolarTide: false,
      highPressureRelaxing: false,
      isRapidDrop: true,
      pressureDelta3HrInHg,
      pressureDelta1HrInHg,
      triggerReason,
      summary: `Falling ${pressureDelta3HrInHg.toFixed(2)} inHg/3h (${pressureDelta1HrInHg.toFixed(2)} inHg/1h) • ${triggerReason}`,
    };
  }

  // High Pressure Relaxing (> 30.05 inHg with gentle fall below rapid-drop override): informational only
  const hasValidPressure = isValidBarometerInHg(pressureInHg);
  if (hasValidPressure && (pressureInHg as number) > 30.05) {
    const isGentleRelaxation =
      (pressureDelta3HrInHg <= -0.03 && pressureDelta3HrInHg > -0.12) ||
      (pressureDelta1HrInHg <= -0.02 && pressureDelta1HrInHg > -0.05);
    if (isGentleRelaxation) {
      return {
        active: false,
        blockedBySolarTide: false,
        highPressureRelaxing: true,
        isRapidDrop: false,
        pressureDelta3HrInHg,
        pressureDelta1HrInHg,
        triggerReason: null,
        summary: `High Pressure Relaxing (${(pressureInHg as number).toFixed(2)} inHg, ${pressureDelta3HrInHg.toFixed(2)} inHg/3h) — informational.`,
      };
    }
    return {
      ...EMPTY_APPROACHING_SYSTEM,
      pressureDelta3HrInHg,
      pressureDelta1HrInHg,
    };
  }

  // Standard Approaching System trigger: pressure <= 30.05 inHg AND 3h <= -0.05 inHg (still falling, not rebounding)
  const meetsStandardTrigger = pressureDelta3HrInHg <= -0.05 && pressureDelta1HrInHg <= -0.01;
  if (!meetsStandardTrigger) {
    return {
      ...EMPTY_APPROACHING_SYSTEM,
      pressureDelta3HrInHg,
      pressureDelta1HrInHg,
    };
  }

  // Suppress clear-sky dry afternoon barometric tide unless rapid drop override occurred
  const localHour = resolveLocalHourDecimal(timestampMs, timezoneId);
  const isAfternoonWindow = localHour >= 11.0 && localHour <= 16.5;
  const isClearSky = !skyCover.isNight && (skyCover.clearSkyRatio ?? 0) >= 0.70;
  const blockedBySolarTide = isAfternoonWindow && isClearSky && dewPointSpreadF > 10.0;

  if (blockedBySolarTide) {
    return {
      active: false,
      blockedBySolarTide: true,
      highPressureRelaxing: false,
      isRapidDrop: false,
      pressureDelta3HrInHg,
      pressureDelta1HrInHg,
      triggerReason: null,
      summary: `Afternoon clear-sky barometric tide (${pressureDelta3HrInHg.toFixed(2)} inHg/3h, spread ${dewPointSpreadF.toFixed(1)}°F) — suppressed.`,
    };
  }

  const reasons: string[] = [];
  if (hasMoistureOrStratus) {
    reasons.push(
      dewPointSpreadF <= 5.0
        ? `moistening spread ${dewPointSpreadF.toFixed(1)}°F`
        : `low stratus (Est. ${cloudBaseFt.toLocaleString()} ft)`
    );
  }
  if (hasSustainedOvercast) {
    reasons.push(`overcast Est. ${cloudBaseFt.toLocaleString()} ft`);
  }
  if (reasons.length === 0) {
    reasons.push('falling barometer');
  }

  const triggerReason = reasons.join(' • ');
  return {
    active: true,
    blockedBySolarTide: false,
    highPressureRelaxing: false,
    isRapidDrop: false,
    pressureDelta3HrInHg,
    pressureDelta1HrInHg,
    triggerReason,
    summary: `Falling ${pressureDelta3HrInHg.toFixed(2)} inHg/3h (${pressureDelta1HrInHg.toFixed(2)} inHg/1h) • ${triggerReason}`,
  };
}

/**
 * Evaluates the 4-Stage Storm System Lifecycle:
 * Stage 1 — Approaching System (0.00 in raw rain in past 2h + falling pressure + moist/overcast or steep drop)
 * Stage 2 — Active Precipitation (Raw Rain Rate > 0.00 in/hr or immediate live onset)
 * Stage 3 — Active System • Break in Precip (dry pause after measurable rain within 2h while system remains overhead)
 * Stage 4 — Clean Departure / All Clear (dry >= 45m & pressure rising >= +0.01 inHg/1h, or system exited)
 */
export function evaluateStormSystemLifecycle(params: {
  liveRainRateInHr: number;
  isLivePrecipOnset?: boolean;
  rainAccum2HrIn: number;
  minutesSinceLastRain: number | null;
  pressureInHg: number;
  pressureDelta3HrInHg: number;
  pressureDelta1HrInHg: number;
  dewPointSpreadF: number;
  cloudBaseFt: number;
  overcastContinuousMinutes: number;
  skyCover: SkyCoverEstimate;
  approachingSystem: ApproachingSystemAnalysis;
}): StormSystemLifecycleAnalysis {
  const {
    liveRainRateInHr,
    isLivePrecipOnset = false,
    rainAccum2HrIn,
    minutesSinceLastRain,
    pressureInHg,
    pressureDelta3HrInHg,
    pressureDelta1HrInHg,
    dewPointSpreadF,
    cloudBaseFt,
    overcastContinuousMinutes,
    skyCover,
    approachingSystem,
  } = params;

  const hasMeasurableRain2Hr = rainAccum2HrIn >= 0.001;
  const pDelta3hStr = `${pressureDelta3HrInHg >= 0 ? '+' : ''}${pressureDelta3HrInHg.toFixed(2)}`;

  // Stage 2: Active Rain / Snow (Raw Rain Rate > 0.00 in/hr or immediate haptic onset)
  if (liveRainRateInHr > 0.0005 || isLivePrecipOnset) {
    return {
      stage: StormSystemLifecycleStage.ACTIVE_PRECIPITATION,
      rainAccum2HrIn,
      minutesSinceLastRain: 0,
      isCleanDeparture: false,
      headline: 'Active Precipitation',
      summary: `Active precipitation (${liveRainRateInHr.toFixed(2)} in/hr) • Pressure ${pressureInHg.toFixed(2)} inHg (${pDelta3hStr} inHg/3h)`,
    };
  }

  // Stage 4 Clean Departure gate: stopped >= 45m AND barometer leveling/rising (>= +0.01 inHg/1h)
  const isCleanDeparture =
    minutesSinceLastRain != null &&
    minutesSinceLastRain >= 45 &&
    pressureDelta1HrInHg >= 0.01;
  if (isCleanDeparture) {
    return {
      stage: StormSystemLifecycleStage.ALL_CLEAR,
      rainAccum2HrIn,
      minutesSinceLastRain,
      isCleanDeparture: true,
      headline: null,
      summary: 'Precipitation stopped ≥ 45m with rising barometer — clean departure.',
    };
  }

  // Stage 3: Mid-Storm Dry Lull (Active System • Break in Precip)
  // Measurable raw rain within past 2h AND system still overhead:
  // pressure still falling <= -0.03 inHg/3h OR pressure remains low < 30.00 inHg under overcast/saturated skies
  const isOvercast =
    overcastContinuousMinutes >= 15 ||
    (!skyCover.isNight && (skyCover.clearSkyRatio ?? 1) < 0.45);
  const isSaturatedOrMoist = dewPointSpreadF <= 5.0 || cloudBaseFt < 2000;
  const isSystemStillOverhead =
    pressureDelta3HrInHg <= -0.03 ||
    (isValidBarometerInHg(pressureInHg) && pressureInHg < 30.0 && (isOvercast || isSaturatedOrMoist));

  if (hasMeasurableRain2Hr && isSystemStillOverhead) {
    return {
      stage: StormSystemLifecycleStage.ACTIVE_SYSTEM_BREAK,
      rainAccum2HrIn,
      minutesSinceLastRain,
      isCleanDeparture: false,
      headline: 'Active System • Break in Precip',
      summary: `Last rain < 2h ago • Pressure ${pressureInHg.toFixed(2)} inHg (${pDelta3hStr} inHg/3h) • Additional bands possible`,
    };
  }

  // Stage 1: Pre-Storm Arrival (Approaching System) — strictly 0.00 in raw rain in past 2 hours
  if (!hasMeasurableRain2Hr && approachingSystem.active) {
    return {
      stage: StormSystemLifecycleStage.APPROACHING_SYSTEM,
      rainAccum2HrIn,
      minutesSinceLastRain,
      isCleanDeparture: false,
      headline: 'Approaching System',
      summary: approachingSystem.summary,
    };
  }

  // Stage 4: All Clear
  return {
    stage: StormSystemLifecycleStage.ALL_CLEAR,
    rainAccum2HrIn,
    minutesSinceLastRain,
    isCleanDeparture: false,
    headline: null,
    summary: 'No active storm system overhead.',
  };
}

/**
 * Evaluates Sheltered-Station Squall Line / Gust Front:
 * 10m Open-Terrain Peak Gust >= 18.0 mph (or Raw Peak Gust >= 14.0 mph) with >= 45° wind shift
 * within 30 minutes AND either rapid cooling (<= -3.0°F in 30m) or mesohigh pressure jump
 * (>= +0.03 inHg in 30m).
 */
export function evaluateSquallLine(params: {
  allObservations24h: StormObservation[];
  openTerrainTrim: number;
  siteCalibration: SiteCalibrationConfig;
  nowMs: number;
}): SquallLineAnalysis {
  const { allObservations24h, openTerrainTrim, siteCalibration, nowMs } = params;
  const obs30m = allObservations24h.filter((o) => o.timestampMs >= nowMs - 32 * 60_000);
  if (obs30m.length < 3) return { ...EMPTY_SQUALL_LINE };

  const seg = Math.max(1, Math.floor(obs30m.length / 3));
  const earlyDir = circularMeanDirectionDeg(obs30m.slice(0, seg));
  const lateDir = circularMeanDirectionDeg(obs30m.slice(obs30m.length - seg));
  const windShift30mDeg =
    earlyDir != null && lateDir != null ? Math.round(signedAngularShiftDeg(earlyDir, lateDir)) : 0;

  let rawPeakGust30mMph = 0;
  let est10mPeakGust30mMph = 0;
  for (const o of obs30m) {
    if (o.gustMph > rawPeakGust30mMph) rawPeakGust30mMph = o.gustMph;
    const est = estimateOpenTerrainWind(
      o.avgMph,
      o.gustMph,
      o.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (est.estPeakGustMph > est10mPeakGust30mMph) {
      est10mPeakGust30mMph = est.estPeakGustMph;
    }
  }

  const validTemps = obs30m.filter((o) => o.airTempF != null);
  const tempDelta30mF =
    validTemps.length >= 2
      ? (validTemps[validTemps.length - 1].airTempF ?? 0) - (validTemps[0].airTempF ?? 0)
      : 0;

  const validPress = obs30m.filter((o) => isValidBarometerInHg(o.pressureInHg));
  const pressureDelta30mInHg =
    validPress.length >= 2
      ? validPress[validPress.length - 1].pressureInHg - validPress[0].pressureInHg
      : 0;

  const hasGustGate = est10mPeakGust30mMph >= 18.0 || rawPeakGust30mMph >= 14.0;
  const hasShiftGate = Math.abs(windShift30mDeg) >= 45;
  const hasThermalOrMesohigh = tempDelta30mF <= -3.0 || pressureDelta30mInHg >= 0.03;
  const active = hasGustGate && hasShiftGate && hasThermalOrMesohigh;

  if (!active) {
    return {
      active: false,
      windShift30mDeg,
      tempDelta30mF,
      pressureDelta30mInHg,
      rawPeakGust30mMph,
      est10mPeakGust30mMph,
      summary: 'No squall line or gust front signature.',
    };
  }

  const drivers: string[] = [];
  if (tempDelta30mF <= -3.0) drivers.push(`rapid cooling ${tempDelta30mF.toFixed(1)}°F/30m`);
  if (pressureDelta30mInHg >= 0.03) {
    drivers.push(`mesohigh jump +${pressureDelta30mInHg.toFixed(2)} inHg/30m`);
  }

  return {
    active: true,
    windShift30mDeg,
    tempDelta30mF,
    pressureDelta30mInHg,
    rawPeakGust30mMph,
    est10mPeakGust30mMph,
    summary: `Squall Line / Gust Front: ${Math.abs(windShift30mDeg)}° shift, ${rawPeakGust30mMph.toFixed(0)} mph raw (${est10mPeakGust30mMph.toFixed(0)} mph 10m est) with ${drivers.join(' & ')}.`,
  };
}

/**
 * Evaluates Gusty Conditions Watch (Gust Factor >= 2.2x with Raw Peak >= 11 mph or 10m Peak >= 15 mph)
 * and Low-Level Shear Watch (pronounced open-terrain gust shear / turbulent boundary-layer mixing).
 */
export function evaluateGustyConditions(params: {
  allObservations24h: StormObservation[];
  openTerrainTrim: number;
  siteCalibration: SiteCalibrationConfig;
  windShift30mDeg: number;
  nowMs: number;
}): GustyConditionsAnalysis {
  const { allObservations24h, openTerrainTrim, siteCalibration, windShift30mDeg, nowMs } = params;
  const obsRecent = allObservations24h.filter((o) => o.timestampMs >= nowMs - 20 * 60_000);
  if (obsRecent.length === 0) return { ...EMPTY_GUSTY_CONDITIONS };

  let rawPeakGustMph = 0;
  let est10mPeakGustMph = 0;
  let sumAvg = 0;
  let peakGustFactor = 1.0;

  for (const o of obsRecent) {
    sumAvg += o.avgMph;
    if (o.gustMph > rawPeakGustMph) rawPeakGustMph = o.gustMph;
    const est = estimateOpenTerrainWind(
      o.avgMph,
      o.gustMph,
      o.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (est.estPeakGustMph > est10mPeakGustMph) {
      est10mPeakGustMph = est.estPeakGustMph;
    }
    if (o.avgMph >= 2.0) {
      const gf = o.gustMph / o.avgMph;
      if (gf > peakGustFactor) peakGustFactor = gf;
    }
  }

  const recentAvg = sumAvg / obsRecent.length;
  const windowGustFactor = recentAvg >= 2.0 ? rawPeakGustMph / recentAvg : 1.0;
  const gustFactor = Math.max(peakGustFactor, windowGustFactor);
  const shearDeltaMph = Math.max(0, est10mPeakGustMph - recentAvg);

  const active = gustFactor >= 2.2 && (rawPeakGustMph >= 11.0 || est10mPeakGustMph >= 15.0);
  const lowLevelShearWatchActive =
    (shearDeltaMph >= 16.0 && est10mPeakGustMph >= 22.0) ||
    (gustFactor >= 2.6 && est10mPeakGustMph >= 25.0) ||
    (Math.abs(windShift30mDeg) >= 50 && est10mPeakGustMph >= 24.0);

  return {
    active,
    gustFactor,
    rawPeakGustMph,
    est10mPeakGustMph,
    lowLevelShearWatchActive,
    shearDeltaMph,
    summary: lowLevelShearWatchActive
      ? `Low-Level Shear Watch: ${gustFactor.toFixed(1)}x gust factor (${rawPeakGustMph.toFixed(0)} mph raw / ${est10mPeakGustMph.toFixed(0)} mph 10m est, shear Δ ${shearDeltaMph.toFixed(0)} mph).`
      : active
      ? `Gusty Conditions Watch: ${gustFactor.toFixed(1)}x gust factor (peak ${rawPeakGustMph.toFixed(0)} mph raw / ${est10mPeakGustMph.toFixed(0)} mph 10m est).`
      : 'Steady boundary-layer flow.',
  };
}

function isOnshoreFromWaterSectors(
  directionDeg: number,
  waterSectors: CompassSector8[],
  toleranceDeg = 35
): CompassSector8 | null {
  const norm = normalizeDeg360(directionDeg);
  const directSector = sectorFromDegrees(norm);
  if (waterSectors.includes(directSector)) return directSector;
  for (const sector of waterSectors) {
    const diff = Math.abs(signedAngularShiftDeg(SECTOR_CENTER_DEG[sector], norm));
    if (diff <= toleranceDeg) return sector;
  }
  return null;
}

/**
 * Waterfront Sea Breeze / Lake Breeze Front Detector (strictly gated on Open-Water sector <= 2 km).
 * Triggers only during daytime (Solar > 100 W/m²) when wind shifts onshore from an Open-Water
 * sector by >= 40° paired with a rapid temperature drop (<= -3.0°F in 60 min) and humidity rise
 * (>= +5% RH in 60 min). Inland/suburban/valley stations without Open-Water sectors return inactive.
 */
export function evaluateSeaLakeBreeze(params: {
  allObservations24h: StormObservation[];
  siteCalibration: SiteCalibrationConfig;
  openTerrainTrim: number;
  nowMs: number;
}): SeaLakeBreezeAnalysis {
  const { allObservations24h, siteCalibration, openTerrainTrim, nowMs } = params;
  const waterSectors2Km = getOpenWaterSectors(siteCalibration, 2);
  if (waterSectors2Km.length === 0 || allObservations24h.length < 3) {
    return { ...EMPTY_SEA_LAKE_BREEZE };
  }

  const latest = allObservations24h[allObservations24h.length - 1];
  if (!latest) return { ...EMPTY_SEA_LAKE_BREEZE };

  // Strictly daytime solar heating gate (> 100 W/m²)
  if (latest.solarRadiationWm2 == null || latest.solarRadiationWm2 <= 100) {
    return { ...EMPTY_SEA_LAKE_BREEZE };
  }

  if (latest.airTempF == null || latest.relativeHumidityPct == null) {
    return { ...EMPTY_SEA_LAKE_BREEZE };
  }

  const estLatest = estimateOpenTerrainWind(
    latest.avgMph,
    latest.gustMph,
    latest.directionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  );
  if (latest.avgMph < 2.5 && estLatest.estSustainedMph < 3.5) {
    return { ...EMPTY_SEA_LAKE_BREEZE };
  }

  const onshoreSector = isOnshoreFromWaterSectors(latest.directionDeg, waterSectors2Km, 35);
  if (!onshoreSector) {
    return { ...EMPTY_SEA_LAKE_BREEZE };
  }

  // Reference observation ~60 minutes prior (searching 40–75 min window)
  const target60m = nowMs - 60 * 60_000;
  let ref60m: StormObservation | null = null;
  let bestDist = Infinity;
  for (const o of allObservations24h) {
    const dtMin = (nowMs - o.timestampMs) / 60_000;
    if (dtMin < 35 || dtMin > 75) continue;
    if (o.airTempF == null || o.relativeHumidityPct == null) continue;
    const dist = Math.abs(o.timestampMs - target60m);
    if (dist < bestDist) {
      bestDist = dist;
      ref60m = o;
    }
  }
  if (!ref60m || ref60m.airTempF == null || ref60m.relativeHumidityPct == null) {
    return { ...EMPTY_SEA_LAKE_BREEZE };
  }

  const windShift60mDeg = Math.abs(signedAngularShiftDeg(ref60m.directionDeg, latest.directionDeg));
  const tempDelta60mF = latest.airTempF - ref60m.airTempF;
  const humidityDelta60mPct = latest.relativeHumidityPct - ref60m.relativeHumidityPct;

  const active =
    windShift60mDeg >= 40 &&
    tempDelta60mF <= -3.0 &&
    humidityDelta60mPct >= 5.0;

  if (!active) {
    return {
      active: false,
      waterSector: onshoreSector,
      windShift60mDeg,
      tempDelta60mF,
      humidityDelta60mPct,
      summary: 'No onshore sea or lake breeze front detected.',
    };
  }

  const fromCard = degreesToCardinal(ref60m.directionDeg);
  const toCard = degreesToCardinal(latest.directionDeg);
  return {
    active: true,
    waterSector: onshoreSector,
    windShift60mDeg,
    tempDelta60mF,
    humidityDelta60mPct,
    summary: `Sea / Lake Breeze Front: Onshore shift ${fromCard}→${toCard} (${Math.round(windShift60mDeg)}° from ${onshoreSector} water), Temp ${tempDelta60mF.toFixed(1)}°F & RH +${humidityDelta60mPct.toFixed(0)}% in 60m.`,
  };
}

/**
 * Lake-Effect Snow Band Detector (strictly gated on Open-Water sector <= 5 km or manual Open Water compass).
 * Triggers ❄️ Lake-Effect Snow Band Risk when Air Temp <= 33.0°F, Wet Bulb <= 32.0°F,
 * brisk onshore/cold-sector wind (10m Open Wind >= 12.0 mph), and low cloud deck/high moisture
 * (LCL <= 2,200 ft && RH >= 80%) OR active haptic precipitation (> 0.00 in/hr), even under steady
 * or rising barometric pressure.
 */
export function evaluateLakeEffectSnowBand(params: {
  siteCalibration: SiteCalibrationConfig;
  airTempF: number;
  wetBulbTempF: number;
  relativeHumidityPct: number;
  cloudBaseFt: number | null;
  windDirectionDeg: number;
  est10mWindMph: number;
  isActivePrecip: boolean;
  isColdAirAdvection?: boolean;
}): LakeEffectSnowAnalysis {
  const {
    siteCalibration,
    airTempF,
    wetBulbTempF,
    relativeHumidityPct,
    cloudBaseFt,
    windDirectionDeg,
    est10mWindMph,
    isActivePrecip,
    isColdAirAdvection = false,
  } = params;

  const waterSectors5Km = getOpenWaterSectors(siteCalibration, 5);
  if (waterSectors5Km.length === 0) {
    return { ...EMPTY_LAKE_EFFECT_SNOW };
  }

  const isFreezingColumn = airTempF <= 33.0 && wetBulbTempF <= 32.0;
  const isOnshore = isOnshoreFromWaterSectors(windDirectionDeg, waterSectors5Km, 45) !== null;
  const isColdSectorFlow =
    isColdAirAdvection || isAngleInSector(windDirectionDeg, 247.5, 67.5);
  const isBriskColdOnshore = est10mWindMph >= 12.0 && (isOnshore || isColdSectorFlow);
  const hasLowDeckOrPrecip =
    isActivePrecip ||
    (cloudBaseFt != null && cloudBaseFt <= 2200 && relativeHumidityPct >= 80);

  const active = isFreezingColumn && isBriskColdOnshore && hasLowDeckOrPrecip;

  return {
    active,
    waterSectors: waterSectors5Km,
    airTempF,
    wetBulbTempF,
    est10mWindMph,
    cloudBaseFt,
    relativeHumidityPct,
    isActivePrecip,
    summary: active
      ? `❄️ Lake-Effect Snow Band Risk (${waterSectors5Km.join('/')} water fetch · Air ${airTempF.toFixed(1)}°F · Tw ${wetBulbTempF.toFixed(1)}°F · 10m ${est10mWindMph.toFixed(0)} mph · ${isActivePrecip ? 'Active Precip' : `LCL ${cloudBaseFt?.toLocaleString() ?? '--'} ft / ${Math.round(relativeHumidityPct)}% RH`}).`
      : 'No lake-effect snow band signature.',
  };
}

/**
 * Severe Convective & Tornadic Risk Signature Detector (Top Red Banner Priority, Toggle-Gated).
 * Evaluates only when enabled is true. Triggers ⚠️ Elevated Tornadic Activity Risk — Check NWS
 * whenever a rapid 15-min barometric plunge (<= -0.05 inHg/15m) occurs alongside a sharp
 * wind direction shift (>= 75°/15m), severe gusts (10m Gust >= 45 mph OR Raw Gust >= 35 mph),
 * and active lightning (<= 12 mi).
 */
export function evaluateSevereConvectiveSignature(params: {
  allObservations24h: StormObservation[];
  rapidWindSpikes?: RapidWindGustSpike[];
  openTerrainTrim: number;
  siteCalibration: SiteCalibrationConfig;
  closestStrikeMi: number | null;
  nowMs: number;
  enabled?: boolean;
}): SevereConvectiveAnalysis {
  const {
    allObservations24h,
    rapidWindSpikes = [],
    openTerrainTrim,
    siteCalibration,
    closestStrikeMi,
    nowMs,
    enabled = true,
  } = params;
  if (!enabled) {
    return { ...EMPTY_SEVERE_CONVECTIVE, closestStrikeMi };
  }
  if (allObservations24h.length < 2 || closestStrikeMi == null || closestStrikeMi > 12.0) {
    return { ...EMPTY_SEVERE_CONVECTIVE, closestStrikeMi };
  }

  const cutoff15m = nowMs - 16 * 60_000;
  const obs15m = allObservations24h.filter((o) => o.timestampMs >= cutoff15m);
  if (obs15m.length < 2) {
    return { ...EMPTY_SEVERE_CONVECTIVE, closestStrikeMi };
  }

  const latest = obs15m[obs15m.length - 1];
  const validPress15m = obs15m.filter((o) => isValidBarometerInHg(o.pressureInHg));
  let pressureDelta15mInHg = 0;
  if (validPress15m.length >= 2) {
    const latestP = validPress15m[validPress15m.length - 1].pressureInHg;
    let maxPriorP = validPress15m[0].pressureInHg;
    for (let i = 0; i < validPress15m.length - 1; i++) {
      if (validPress15m[i].pressureInHg > maxPriorP) {
        maxPriorP = validPress15m[i].pressureInHg;
      }
    }
    pressureDelta15mInHg = Math.min(
      latestP - validPress15m[0].pressureInHg,
      latestP - maxPriorP
    );
  }

  let windShift15mDeg = 0;
  let rawPeakGustMph = 0;
  let est10mPeakGustMph = 0;
  for (const o of obs15m) {
    if (o.gustMph > rawPeakGustMph) {
      rawPeakGustMph = o.gustMph;
    }
    const est = estimateOpenTerrainWind(
      o.avgMph,
      o.gustMph,
      o.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (est.estPeakGustMph > est10mPeakGustMph) {
      est10mPeakGustMph = est.estPeakGustMph;
    }
    const shift = Math.abs(signedAngularShiftDeg(o.directionDeg, latest.directionDeg));
    if (shift > windShift15mDeg) {
      windShift15mDeg = shift;
    }
  }

  for (const spike of rapidWindSpikes) {
    if (spike.timestampMs < cutoff15m) continue;
    if (spike.gustMph > rawPeakGustMph) {
      rawPeakGustMph = spike.gustMph;
    }
    const est = estimateOpenTerrainWind(
      spike.avgMph,
      spike.gustMph,
      spike.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (est.estPeakGustMph > est10mPeakGustMph) {
      est10mPeakGustMph = est.estPeakGustMph;
    }
    const shift = Math.abs(signedAngularShiftDeg(spike.directionDeg, latest.directionDeg));
    if (shift > windShift15mDeg) {
      windShift15mDeg = shift;
    }
  }

  const active =
    pressureDelta15mInHg <= -0.05 &&
    windShift15mDeg >= 75 &&
    (est10mPeakGustMph >= 45.0 || rawPeakGustMph >= 35.0) &&
    closestStrikeMi <= 12.0;

  return {
    active,
    pressureDelta15mInHg,
    windShift15mDeg,
    rawPeakGustMph,
    est10mPeakGustMph,
    closestStrikeMi,
    summary: active
      ? `⚠️ Elevated Tornadic Activity Risk — Check NWS: ΔP ${pressureDelta15mInHg.toFixed(2)} inHg/15m • Shift ${Math.round(windShift15mDeg)}° • Gust ${rawPeakGustMph.toFixed(0)} mph raw (${est10mPeakGustMph.toFixed(0)} mph 10m) • Lightning ${closestStrikeMi.toFixed(1)} mi — Check NWS Doppler radar and official warnings immediately.`
      : 'No severe convective or tornadic surface signature.',
  };
}

/**
 * Tropical / Rapid-Deepening Storm Watch Detector.
 * Triggers when barometric pressure drops rapidly (<= -0.09 inHg/1h OR <= -0.20 inHg/3h) paired
 * with 10m Open Gusts >= 39 mph (Tropical Storm force) or >= 58 mph (Hurricane / Severe Gale force).
 */
export function evaluateTropicalRapidDeepeningWatch(params: {
  pressureInHg: number;
  pressureDelta1HrInHg: number;
  pressureDelta3HrInHg: number;
  est10mPeakGustMph: number;
}): TropicalStormWatchAnalysis {
  const { pressureInHg, pressureDelta1HrInHg, pressureDelta3HrInHg, est10mPeakGustMph } = params;

  const rapidDeepening = pressureDelta1HrInHg <= -0.09 || pressureDelta3HrInHg <= -0.20;
  if (!rapidDeepening || est10mPeakGustMph < 39.0) {
    return {
      active: false,
      severity: 'none',
      pressureDelta1HrInHg,
      pressureDelta3HrInHg,
      est10mPeakGustMph,
      label: 'Clear',
      summary: 'No tropical or rapid-deepening pressure crash detected.',
    };
  }

  const isHurricaneGale = est10mPeakGustMph >= 58.0;
  const forceText = isHurricaneGale ? 'Hurricane / Severe Gale Force' : 'Tropical Storm Force';
  const label = isHurricaneGale
    ? 'Tropical / Rapid-Deepening Watch (Hurricane / Severe Gale)'
    : 'Tropical / Rapid-Deepening Watch (Tropical Storm Force)';
  const pStr = isValidBarometerInHg(pressureInHg) ? `${pressureInHg.toFixed(2)} inHg` : '--';

  return {
    active: true,
    severity: isHurricaneGale ? 'hurricane_gale' : 'tropical_storm',
    pressureDelta1HrInHg,
    pressureDelta3HrInHg,
    est10mPeakGustMph,
    label,
    summary: `Tropical / Rapid-Deepening Watch (${forceText}): Pressure ${pStr} (${pressureDelta1HrInHg.toFixed(2)} inHg/1h, ${pressureDelta3HrInHg.toFixed(2)} inHg/3h) with 10m Peak Gust ${est10mPeakGustMph.toFixed(0)} mph.`,
  };
}

/**
 * Mountain Downslope Warming (Chinook / Foehn Wind Detector).
 * Strictly gated on 17-point Open-Meteo terrain relief >= 750 ft (>= 228.6 m) within 3 km.
 * Triggers when brisk cross-ridge winds (10m Wind >= 15 mph) produce a sudden temperature spike
 * (>= +5.0°F/hr) alongside a sharp humidity plunge (<= -15% RH/hr).
 */
export function evaluateDownslopeWarming(params: {
  allObservations24h: StormObservation[];
  siteCalibration: SiteCalibrationConfig;
  openTerrainTrim: number;
  nowMs: number;
}): DownslopeWarmingAnalysis {
  const { allObservations24h, siteCalibration, openTerrainTrim, nowMs } = params;
  const maxReliefM = siteCalibration.detectedMaxRidgeReliefMeters ?? 0;
  const maxReliefFt = maxReliefM * METERS_TO_FEET;

  // Strict terrain relief gate: >= 750 ft (>= 228.6 m) within 3 km
  if (maxReliefM < 228.6 || allObservations24h.length < 3) {
    return { ...EMPTY_DOWNSLOPE_WARMING, maxReliefFt };
  }

  const latest = allObservations24h[allObservations24h.length - 1];
  if (!latest || latest.airTempF == null || latest.relativeHumidityPct == null) {
    return { ...EMPTY_DOWNSLOPE_WARMING, maxReliefFt };
  }

  const estLatest = estimateOpenTerrainWind(
    latest.avgMph,
    latest.gustMph,
    latest.directionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  );
  // Check brisk cross-ridge 10m wind (>= 15 mph sustained or 15+ mph gust with >= 10 mph sustained)
  const effective10mWind =
    estLatest.estSustainedMph >= 15.0
      ? estLatest.estSustainedMph
      : estLatest.estSustainedMph >= 10.0
      ? estLatest.estPeakGustMph
      : estLatest.estSustainedMph;

  // Find observation ~60 minutes prior (45–75 min window)
  const target60m = nowMs - 60 * 60_000;
  let ref1h: StormObservation | null = null;
  let bestDist = Infinity;
  for (const o of allObservations24h) {
    const dtMin = (nowMs - o.timestampMs) / 60_000;
    if (dtMin < 40 || dtMin > 75) continue;
    if (o.airTempF == null || o.relativeHumidityPct == null) continue;
    const dist = Math.abs(o.timestampMs - target60m);
    if (dist < bestDist) {
      bestDist = dist;
      ref1h = o;
    }
  }
  if (!ref1h || ref1h.airTempF == null || ref1h.relativeHumidityPct == null) {
    return { ...EMPTY_DOWNSLOPE_WARMING, maxReliefFt };
  }

  const tempDelta1HrF = latest.airTempF - ref1h.airTempF;
  const humidityDelta1HrPct = latest.relativeHumidityPct - ref1h.relativeHumidityPct;

  const active =
    effective10mWind >= 15.0 &&
    tempDelta1HrF >= 5.0 &&
    humidityDelta1HrPct <= -15.0;

  return {
    active,
    maxReliefFt,
    est10mWindMph: effective10mWind,
    tempDelta1HrF,
    humidityDelta1HrPct,
    label: active ? 'Downslope Warming (Foehn / Chinook)' : 'Inactive',
    summary: active
      ? `Downslope Warming (Foehn / Chinook): +${tempDelta1HrF.toFixed(1)}°F/hr & ${humidityDelta1HrPct.toFixed(0)}% RH/hr on ${effective10mWind.toFixed(0)} mph 10m cross-ridge wind (Relief ${Math.round(maxReliefFt).toLocaleString()} ft).`
      : 'No downslope Foehn / Chinook compression warming signature.',
  };
}

/**
 * Complete 6-Type Frontal & Boundary Detector (Cold Front, Warm Front, Occluded Front,
 * Dry Frontal Passage, Frontal Boundary Zone / Stationary Boundary, General Frontal Passage)
 * plus Day & Night Approaching System fallback.
 */
export function analyzeFrontalBoundary(params: {
  windowObservations: StormObservation[];
  allObservations24h?: StormObservation[];
  interval: StormInterval;
  pressureDelta3HrInHg: number;
  pressureDelta1HrInHg?: number;
  openTerrainTrim?: number;
  siteCalibration?: SiteCalibrationConfig;
  isOvercast?: boolean;
  isWetConditions?: boolean;
  skyCover?: SkyCoverEstimate;
  currentPressureInHg?: number;
  approachingSystem?: ApproachingSystemAnalysis;
}): FrontalBoundaryAnalysis {
  const {
    windowObservations,
    allObservations24h = windowObservations,
    interval,
    pressureDelta3HrInHg,
    pressureDelta1HrInHg = 0,
    openTerrainTrim = 1.0,
    siteCalibration = DEFAULT_SITE_CALIBRATION,
    isOvercast = false,
    isWetConditions = false,
    skyCover,
    currentPressureInHg,
    approachingSystem,
  } = params;

  if (windowObservations.length < 4) {
    return {
      ...EMPTY_FRONTAL_BOUNDARY,
      summary: `Collecting ${interval} observations to analyze wind shift, dew point change, and pressure inflection.`,
    };
  }

  const n = windowObservations.length;
  const segSize = Math.max(2, Math.floor(n / 3));
  const earlySlice = windowObservations.slice(0, segSize);
  const midSlice = windowObservations.slice(segSize, Math.max(segSize + 1, n - segSize));
  const recentSlice = windowObservations.slice(n - segSize);

  const earlyDir = circularMeanDirectionDeg(earlySlice);
  const midDir = circularMeanDirectionDeg(midSlice);
  const recentDir = circularMeanDirectionDeg(recentSlice);
  const rawShift =
    earlyDir != null && recentDir != null ? signedAngularShiftDeg(earlyDir, recentDir) : 0;
  const windShiftDeg = Math.round(rawShift);
  const absShift = Math.abs(windShiftDeg);
  const windShiftType: 'veering' | 'backing' | 'steady' =
    windShiftDeg >= 20 ? 'veering' : windShiftDeg <= -20 ? 'backing' : 'steady';

  const fromCardinal = earlyDir != null ? degreesToCardinal(earlyDir) : '—';
  const toCardinal = recentDir != null ? degreesToCardinal(recentDir) : '—';

  // Smooth dew point & air temperature deltas over selected window
  const validDp = windowObservations.filter((o) => o.dewPointF != null);
  let dewPointDeltaF = 0;
  if (validDp.length >= 2) {
    const k = Math.min(4, Math.max(1, Math.floor(validDp.length / 4)));
    const startAvg = validDp.slice(0, k).reduce((sum, o) => sum + (o.dewPointF ?? 0), 0) / k;
    const endAvg =
      validDp.slice(validDp.length - k).reduce((sum, o) => sum + (o.dewPointF ?? 0), 0) / k;
    dewPointDeltaF = endAvg - startAvg;
  }

  const validTemp = windowObservations.filter((o) => o.airTempF != null);
  let tempDeltaF = 0;
  if (validTemp.length >= 2) {
    const k = Math.min(4, Math.max(1, Math.floor(validTemp.length / 4)));
    const startT = validTemp.slice(0, k).reduce((sum, o) => sum + (o.airTempF ?? 0), 0) / k;
    const endT =
      validTemp.slice(validTemp.length - k).reduce((sum, o) => sum + (o.airTempF ?? 0), 0) / k;
    tempDeltaF = endT - startT;
  }

  // 1–3h focused thermal/moisture swings for Dry Front & Stationary Boundary evaluation
  const latestObs = windowObservations[n - 1];
  const obs1to3h = allObservations24h.filter(
    (o) => o.timestampMs >= latestObs.timestampMs - 3 * 3600_000
  );
  const dp1to3h = obs1to3h.filter((o) => o.dewPointF != null).map((o) => o.dewPointF as number);
  const t1to3h = obs1to3h.filter((o) => o.airTempF != null).map((o) => o.airTempF as number);
  const dewPointDelta1to3hF = dp1to3h.length >= 2 ? dp1to3h[dp1to3h.length - 1] - dp1to3h[0] : dewPointDeltaF;
  const tempDelta1to3hF = t1to3h.length >= 2 ? t1to3h[t1to3h.length - 1] - t1to3h[0] : tempDeltaF;
  const dpSwing1to3hF = dp1to3h.length >= 2 ? Math.max(...dp1to3h) - Math.min(...dp1to3h) : Math.abs(dewPointDeltaF);
  const tempSwing1to3hF = t1to3h.length >= 2 ? Math.max(...t1to3h) - Math.min(...t1to3h) : Math.abs(tempDeltaF);

  // Direction oscillation detector for stalled Frontal Boundary Zone (>= 50° back-and-forth swing)
  let oscillationDeg = 0;
  let hasBoundaryReversal = false;
  if (earlyDir != null && midDir != null && recentDir != null) {
    const leg1 = signedAngularShiftDeg(earlyDir, midDir);
    const leg2 = signedAngularShiftDeg(midDir, recentDir);
    if (leg1 * leg2 < 0) {
      oscillationDeg = Math.round(Math.min(Math.abs(leg1), Math.abs(leg2)));
      hasBoundaryReversal = Math.max(Math.abs(leg1), Math.abs(leg2)) >= 50 && oscillationDeg >= 30;
    }
  }
  if (!hasBoundaryReversal && obs1to3h.length >= 6) {
    // Check 4 sub-slices across 1–3h for >= 50° oscillation with reversal
    const q = Math.max(2, Math.floor(obs1to3h.length / 4));
    const dirs: number[] = [];
    for (let i = 0; i < 4; i++) {
      const d = circularMeanDirectionDeg(obs1to3h.slice(i * q, (i + 1) * q));
      if (d != null) dirs.push(d);
    }
    if (dirs.length >= 3) {
      let maxSwing = 0;
      let prevSign = 0;
      let reversed = false;
      for (let i = 1; i < dirs.length; i++) {
        const s = signedAngularShiftDeg(dirs[i - 1], dirs[i]);
        if (Math.abs(s) > maxSwing) maxSwing = Math.abs(s);
        const sign = s >= 20 ? 1 : s <= -20 ? -1 : 0;
        if (sign !== 0 && prevSign !== 0 && sign !== prevSign) reversed = true;
        if (sign !== 0) prevSign = sign;
      }
      if (reversed && maxSwing >= 50) {
        hasBoundaryReversal = true;
        oscillationDeg = Math.max(oscillationDeg, Math.round(maxSwing));
      }
    }
  }

  // Barometric fall-then-rise trough inflection & hourly rate
  const validP = windowObservations.filter((o) => isValidBarometerInHg(o.pressureInHg));
  let pressureTroughDropInHg = 0;
  let pressureReboundInHg = 0;
  let pressureRateInHgHr = 0;
  let pressureDeltaWindowInHg = 0;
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
    pressureDeltaWindowInHg = latestP.pressureInHg - validP[0].pressureInHg;
    pressureTroughDropInHg = minP - preTroughMax; // <= 0
    pressureReboundInHg = latestP.pressureInHg - minP; // >= 0

    const rateLookbackMs = Math.min(stormIntervalHours(interval), 3) * 3600_000;
    const rateCutoff = latestP.timestampMs - rateLookbackMs;
    const rateRef = validP.find((o) => o.timestampMs >= rateCutoff) ?? validP[0];
    const dtHours = Math.max(0.25, (latestP.timestampMs - rateRef.timestampMs) / 3600_000);
    pressureRateInHgHr = (latestP.pressureInHg - rateRef.pressureInHg) / dtHours;

    hasFallThenRiseInflection =
      minIdx > 0 &&
      minIdx < validP.length - 1 &&
      pressureTroughDropInHg <= -0.025 &&
      pressureReboundInHg >= 0.020;
  }

  // Wind speed & 10m open-terrain aggregates for recent slice
  const earlyAvgGust =
    earlySlice.reduce((sum, o) => sum + o.gustMph, 0) / Math.max(1, earlySlice.length);
  let recentPeakGust = 0;
  let recentSumAvg = 0;
  let recent10mSumAvg = 0;
  let recent10mPeakGust = 0;

  for (const o of recentSlice) {
    recentSumAvg += o.avgMph;
    if (o.gustMph > recentPeakGust) recentPeakGust = o.gustMph;
    const est = estimateOpenTerrainWind(
      o.avgMph,
      o.gustMph,
      o.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    recent10mSumAvg += est.estSustainedMph;
    if (est.estPeakGustMph > recent10mPeakGust) recent10mPeakGust = est.estPeakGustMph;
  }

  const recentAvgWind = recentSumAvg / Math.max(1, recentSlice.length);
  const recent10mAvgWind = recent10mSumAvg / Math.max(1, recentSlice.length);
  const gustSurgeMph = Math.max(0, recentPeakGust - earlyAvgGust);

  const shiftLabel =
    windShiftType === 'steady'
      ? `steady ${toCardinal}`
      : `${windShiftType} ${Math.abs(windShiftDeg)}° (${fromCardinal} → ${toCardinal})`;

  const baseResult = {
    windShiftDeg,
    windShiftType,
    fromCardinal,
    toCardinal,
    dewPointDeltaF,
    tempDeltaF,
    pressureRateInHgHr,
    pressureTroughDropInHg,
    pressureReboundInHg,
    hasFallThenRiseInflection,
    gustSurgeMph,
    oscillationDeg,
  };

  // 1. Cold Front Passage: >= 35° clockwise veer into 290°–20° (WNW–N), <= -4.0°F ΔTd,
  //    and >= +0.03 inHg pressure rise (or Falling -> Rising inflection).
  const isColdFrontVeer =
    windShiftDeg >= 35 && recentDir != null && isAngleInSector(recentDir, 290, 20);
  const hasColdFrontPressure =
    pressureReboundInHg >= 0.03 ||
    pressureDeltaWindowInHg >= 0.03 ||
    pressureDelta3HrInHg >= 0.03 ||
    (hasFallThenRiseInflection && pressureReboundInHg >= 0.025);
  if (isColdFrontVeer && dewPointDeltaF <= -4.0 && hasColdFrontPressure) {
    return {
      ...baseResult,
      regime: FrontalRegime.COLD_FRONT,
      label: 'Cold Front Passage',
      summary: `Cold Front Passage: clockwise veer ${windShiftDeg}° (${fromCardinal} → ${toCardinal}), ΔTd ${dewPointDeltaF.toFixed(1)}°F, and pressure rebound +${Math.max(pressureReboundInHg, pressureDelta3HrInHg, pressureDeltaWindowInHg).toFixed(2)} inHg.`,
    };
  }

  // 2. Warm Front Passage: >= 35° clockwise veer from NE–E–SE into 150°–240° (S–SW),
  //    >= +4.0°F ΔTd rise, and pressure leveling off after a fall.
  const isWarmFrontVeer =
    windShiftDeg >= 35 &&
    earlyDir != null &&
    recentDir != null &&
    isAngleInSector(earlyDir, 25, 155) &&
    isAngleInSector(recentDir, 150, 240);
  const pressureLeveledAfterFall =
    (pressureTroughDropInHg <= -0.02 && pressureRateInHgHr >= -0.015) ||
    (pressureDelta3HrInHg <= -0.02 && pressureDelta1HrInHg >= -0.015);
  if (isWarmFrontVeer && dewPointDeltaF >= 4.0 && pressureLeveledAfterFall) {
    return {
      ...baseResult,
      regime: FrontalRegime.WARM_FRONT,
      label: 'Warm Front Passage',
      summary: `Warm Front Passage: clockwise veer ${windShiftDeg}° (${fromCardinal} → ${toCardinal}), ΔTd +${dewPointDeltaF.toFixed(1)}°F, with barometer leveling after a ${Math.abs(Math.min(pressureTroughDropInHg, pressureDelta3HrInHg)).toFixed(2)} inHg fall.`,
    };
  }

  // Verified 1–3h V-shaped barometric curve specifically for Occluded Front Passage:
  // requires drop of at least -0.04 inHg over prior 1–3h followed by sharp rebound rise >= +0.04 inHg
  const validP1to3h = obs1to3h.filter((o) => isValidBarometerInHg(o.pressureInHg));
  let vCurveDrop1to3hInHg = 0;
  let vCurveRebound1to3hInHg = 0;
  let hasVerifiedVShapedCurve = false;

  if (validP1to3h.length >= 6) {
    const spanMs =
      validP1to3h[validP1to3h.length - 1].timestampMs - validP1to3h[0].timestampMs;
    if (spanMs >= 45 * 60_000) {
      let minIdx3h = 0;
      let minP3h = validP1to3h[0].pressureInHg;
      for (let i = 1; i < validP1to3h.length; i++) {
        if (validP1to3h[i].pressureInHg < minP3h) {
          minP3h = validP1to3h[i].pressureInHg;
          minIdx3h = i;
        }
      }
      let preMax3h = validP1to3h[0].pressureInHg;
      for (let i = 0; i <= minIdx3h; i++) {
        if (validP1to3h[i].pressureInHg > preMax3h) {
          preMax3h = validP1to3h[i].pressureInHg;
        }
      }
      const latestP3h = validP1to3h[validP1to3h.length - 1];
      vCurveDrop1to3hInHg = minP3h - preMax3h; // <= 0
      vCurveRebound1to3hInHg = latestP3h.pressureInHg - minP3h; // >= 0
      const dropDurationMs =
        validP1to3h[minIdx3h].timestampMs - validP1to3h[0].timestampMs;
      const reboundDurationMs =
        latestP3h.timestampMs - validP1to3h[minIdx3h].timestampMs;

      hasVerifiedVShapedCurve =
        minIdx3h > 0 &&
        minIdx3h < validP1to3h.length - 1 &&
        dropDurationMs >= 10 * 60_000 &&
        reboundDurationMs >= 10 * 60_000 &&
        vCurveDrop1to3hInHg <= -0.04 &&
        vCurveRebound1to3hInHg >= 0.04;
    }
  }

  // 3. Occluded Front Passage: verified V-shaped barometric curve (drop <= -0.04 inHg over prior 1–3h
  //    followed by sharp rebound rise >= +0.04 inHg) + >= 35° wind shift under Overcast or wet conditions.
  if (hasVerifiedVShapedCurve && absShift >= 35 && (isOvercast || isWetConditions)) {
    return {
      ...baseResult,
      regime: FrontalRegime.OCCLUDED_FRONT,
      label: 'Occluded Front Passage',
      summary: `Occluded Front Passage: verified V-shaped barometric trough (${vCurveDrop1to3hInHg.toFixed(2)} then +${vCurveRebound1to3hInHg.toFixed(2)} inHg) with ${shiftLabel} under ${isWetConditions ? 'wet' : 'overcast'} skies.`,
    };
  }

  // 4. Dry Frontal Passage: >= 35° wind shift with steady/rising pressure and EITHER
  //    (a) brisk wind (10m Avg >= 7.5 mph or Raw Avg >= 4.5 mph) with <= -4.0°F ΔTd, OR
  //    (b) sharp air-mass drying (ΔTd <= -6.0°F in 1–3h) under >= 3.0 mph sheltered winds
  //    (explicitly blocking calm sunrise warm-ups where +T occurs with < 3.0 mph wind).
  const isSteadyOrRisingPressure =
    pressureDelta3HrInHg >= -0.02 || pressureRateInHgHr >= -0.008 || pressureReboundInHg >= 0.02;
  const isCalmSunriseWarmup =
    tempDelta1to3hF > 0 && recentAvgWind < 3.0 && recent10mAvgWind < 3.0;
  const dryBriskBranch =
    (recent10mAvgWind >= 7.5 || recentAvgWind >= 4.5) && dewPointDeltaF <= -4.0;
  const drySharpDryingBranch =
    (dewPointDelta1to3hF <= -6.0 || dewPointDeltaF <= -6.0) &&
    (recentAvgWind >= 3.0 || recent10mAvgWind >= 3.0) &&
    !isCalmSunriseWarmup;

  if (absShift >= 35 && isSteadyOrRisingPressure && (dryBriskBranch || drySharpDryingBranch)) {
    const dryDetail = drySharpDryingBranch
      ? `sharp drying ΔTd ${Math.min(dewPointDelta1to3hF, dewPointDeltaF).toFixed(1)}°F`
      : `brisk post-frontal flow (${recent10mAvgWind.toFixed(1)} mph 10m est, ΔTd ${dewPointDeltaF.toFixed(1)}°F)`;
    return {
      ...baseResult,
      regime: FrontalRegime.DRY_FRONT,
      label: 'Dry Frontal Passage',
      summary: `Dry Frontal Passage: ${shiftLabel} with steady/rising pressure and ${dryDetail}.`,
    };
  }

  // Clear-Sky / Solar Reality Check for Frontal Boundary Zone
  const resolvedPressureInHg =
    isValidBarometerInHg(currentPressureInHg)
      ? (currentPressureInHg as number)
      : validP.length > 0
      ? validP[validP.length - 1].pressureInHg
      : NaN;
  const hasHighPressureRidge =
    isValidBarometerInHg(resolvedPressureInHg) && resolvedPressureInHg > 30.15;
  const hasFallingLowPressure =
    isValidBarometerInHg(resolvedPressureInHg) &&
    resolvedPressureInHg <= 30.10 &&
    (pressureDelta3HrInHg <= -0.02 || pressureDelta1HrInHg <= -0.01);

  // Detect falling vs rising solar radiation during daytime (cloud thickening vs morning heating)
  const validSolar1to3h = obs1to3h
    .filter((o) => o.solarRadiationWm2 != null)
    .map((o) => o.solarRadiationWm2 as number);
  let isSolarFalling = false;
  let isSolarRising = false;
  if (validSolar1to3h.length >= 4 && skyCover && !skyCover.isNight) {
    const kSol = Math.min(4, Math.max(1, Math.floor(validSolar1to3h.length / 4)));
    const earlySol =
      validSolar1to3h.slice(0, kSol).reduce((sum, v) => sum + v, 0) / kSol;
    const recentSol =
      validSolar1to3h.slice(validSolar1to3h.length - kSol).reduce((sum, v) => sum + v, 0) / kSol;
    isSolarFalling =
      (earlySol >= 180 && recentSol <= earlySol * 0.65 && earlySol - recentSol >= 100) ||
      (skyCover.clearSkyRatio != null && skyCover.clearSkyRatio < 0.55);
    isSolarRising = recentSol >= earlySol + 35 && recentSol >= 50;
  }

  const isBrightClearSky =
    skyCover != null &&
    !skyCover.isNight &&
    ((skyCover.clearSkyRatio ?? 0) >= 0.70 ||
      ((latestObs.solarRadiationWm2 ?? 0) >= 220 && (skyCover.clearSkyRatio ?? 0) >= 0.62) ||
      (isSolarRising && (skyCover.clearSkyRatio ?? 0) >= 0.62));

  const isTemperatureRising =
    (tempDelta1to3hF > 0 || tempDeltaF > 0) &&
    tempDelta1to3hF > -2.0 &&
    tempDeltaF > -1.0;

  const isRisingTempClearRidgeHeating =
    hasHighPressureRidge &&
    recentAvgWind < 6.0 &&
    isTemperatureRising &&
    dewPointDelta1to3hF > -2.0 &&
    dewPointDeltaF > -2.5 &&
    !isOvercast &&
    !isWetConditions &&
    isBrightClearSky &&
    !isSolarFalling;

  // 5. Frontal Boundary Zone (Stationary Boundary):
  //    (a) Stalled boundary wind oscillations >= 50° with >= 4.0°F thermal/moisture swing over 1–3h,
  //        re-classified as Ridge Axis / Return Flow during calm clear-sky high-pressure heating; OR
  //    (b) Any wind shift >= 60° paired with sustained winds >= 6.0 mph, cooling or dew-point drops,
  //        falling pressure <= 30.10 inHg, or overcast/falling solar radiation.
  const hasStalledBoundaryOscillation =
    hasBoundaryReversal && oscillationDeg >= 50 && (tempSwing1to3hF >= 4.0 || dpSwing1to3hF >= 4.0);
  const hasMajorShiftWithFrontSupport =
    absShift >= 60 &&
    (recentAvgWind >= 6.0 ||
      tempDelta1to3hF <= -2.0 ||
      dewPointDelta1to3hF <= -2.5 ||
      hasFallingLowPressure ||
      isOvercast ||
      isSolarFalling);

  if (hasStalledBoundaryOscillation) {
    if (isRisingTempClearRidgeHeating) {
      return {
        ...baseResult,
        regime: FrontalRegime.RIDGE_RETURN_FLOW,
        label: 'Ridge Axis / Return Flow',
        summary: `Ridge Axis / Return Flow: light ${oscillationDeg}° wind shift (${fromCardinal} → ${toCardinal}, ${recentAvgWind.toFixed(1)} mph avg) under clear-sky high pressure (${resolvedPressureInHg.toFixed(2)} inHg) and morning/midday heating.`,
      };
    }
    return {
      ...baseResult,
      regime: FrontalRegime.STATIONARY_BOUNDARY,
      label: 'Frontal Boundary Zone',
      summary: `Frontal Boundary Zone: stalled boundary with ${oscillationDeg}° wind oscillations and ${Math.max(tempSwing1to3hF, dpSwing1to3hF).toFixed(1)}°F thermal/moisture swing over 1–3h.`,
    };
  }

  // 6. Frontal Passage (General Synoptic Shift): >= 60° shift evaluated with 10m Open-Terrain wind gate
  //    (10m Avg >= 8.0 mph or 10m Gust >= 18.0 mph), excluding calm clear-sky ridge heating shifts.
  if (
    absShift >= 60 &&
    (recent10mPeakGust >= 18.0 || (recent10mAvgWind >= 8.0 && !isRisingTempClearRidgeHeating))
  ) {
    return {
      ...baseResult,
      regime: FrontalRegime.FRONTAL_PASSAGE,
      label: 'Frontal Passage',
      summary: `Frontal Passage: major ${shiftLabel} across 10m open-terrain flow (${recent10mAvgWind.toFixed(1)} mph avg / ${recent10mPeakGust.toFixed(0)} mph gust).`,
    };
  }

  // Keep Frontal Boundary Zone active for >= 60° wind shift paired with real frontal support
  if (hasMajorShiftWithFrontSupport) {
    return {
      ...baseResult,
      regime: FrontalRegime.STATIONARY_BOUNDARY,
      label: 'Frontal Boundary Zone',
      summary: `Frontal Boundary Zone: ${shiftLabel} (${recentAvgWind.toFixed(1)} mph avg, ΔT ${tempDelta1to3hF >= 0 ? '+' : ''}${tempDelta1to3hF.toFixed(1)}°F, ΔTd ${dewPointDelta1to3hF >= 0 ? '+' : ''}${dewPointDelta1to3hF.toFixed(1)}°F).`,
    };
  }

  // Light wind shift under bright high-pressure ridge heating -> informational Ridge Axis / Return Flow
  if (absShift >= 35 && isRisingTempClearRidgeHeating) {
    return {
      ...baseResult,
      regime: FrontalRegime.RIDGE_RETURN_FLOW,
      label: 'Ridge Axis / Return Flow',
      summary: `Ridge Axis / Return Flow: light ${shiftLabel} (${recentAvgWind.toFixed(1)} mph avg) under clear-sky high pressure (${resolvedPressureInHg.toFixed(2)} inHg).`,
    };
  }

  // Fallback: Day & Night Approaching System
  if (approachingSystem?.active) {
    return {
      ...baseResult,
      regime: FrontalRegime.APPROACHING_SYSTEM,
      label: 'Approaching System',
      summary: approachingSystem.summary,
    };
  }

  return {
    ...baseResult,
    regime: FrontalRegime.NONE,
    label: 'Steady Air Mass',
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
  dewPointDelta3HrF?: number;
  tempDeltaF: number;
  tempDelta3HrF?: number;
  windowLabel: string;
  solarRadiationWm2: number;
  rainAccum12HrIn: number;
  rawAvgWindMph: number;
  est10mAvgWindMph?: number;
  peakGustMph?: number;
  isHapticPrecipOnsetActive: boolean;
  isDewPointSpreadNarrowing: boolean;
  isValleyColdPool: boolean;
  isColdAirAdvection?: boolean;
  squallLineActive?: boolean;
  frontalBoundary?: FrontalBoundaryAnalysis;
  windDirectionDeg: number;
  pressureDelta3HrInHg: number;
  pressureDelta1HrInHg?: number;
  relativeHumidityPct?: number;
  skyCover?: SkyCoverEstimate;
  siteCalibration?: SiteCalibrationConfig;
  upperAirData?: UpperAirColumnData | null;
}): PrecipitationPhaseAnalysis {
  const {
    airTempF,
    wetBulbTempF,
    dewPointF,
    deltaTF,
    rainRateInHr,
    dewPointDelta1HrF,
    dewPointDelta3HrF = 0,
    tempDelta3HrF = 0,
    rainAccum12HrIn,
    rawAvgWindMph,
    est10mAvgWindMph,
    peakGustMph = 0,
    isHapticPrecipOnsetActive,
    isDewPointSpreadNarrowing,
    isValleyColdPool,
    isColdAirAdvection = false,
    squallLineActive = false,
    frontalBoundary,
    windDirectionDeg,
    pressureDelta3HrInHg,
    pressureDelta1HrInHg = 0,
    relativeHumidityPct,
    solarRadiationWm2,
    skyCover,
    siteCalibration = DEFAULT_SITE_CALIBRATION,
    upperAirData = null,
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
  const isActivePrecip = rainRateInHr > 0.0005 || isHapticPrecipOnsetActive;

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

  // Temperature-Gated Frost Label: only display / Frost or Frost Risk when Air Temp <= 36.0°F or Wet Bulb <= 34.0°F
  const isFrostTempEligible = airTempF <= 36.0 || wetBulbTempF <= 34.0;

  const valleyColdPoolBadgeLabel =
    valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION
      ? isFrostTempEligible
        ? 'Valley Cold Pool • Fog / Frost Risk'
        : 'Valley Cold Pool • Fog'
      : valleyColdPoolStage === ValleyColdPoolStage.STAGE_1_INVERSION
      ? 'Valley Cold Pool'
      : null;

  const valleyColdPoolPillLabel =
    valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION
      ? isFrostTempEligible
        ? 'Valley Cold Pool • Fog/Frost'
        : 'Valley Cold Pool • Fog'
      : valleyColdPoolStage === ValleyColdPoolStage.STAGE_1_INVERSION
      ? 'Valley Cold Pool'
      : null;

  // Basin-adjusted effective surface temperature during dry calm Valley Cold Pool drainage
  const activeBasinCoolingF = isColdPoolActive ? basin.basinCoolingOffsetF : 0;
  const activeFeelsLikeOffsetF = isColdPoolActive ? basin.feelsLikeOffsetF : 0;
  const effectiveSurfaceTempF = airTempF - activeBasinCoolingF * 0.65;

  // Ground Fog / Active Fog evaluation
  const fogRisk =
    !isActivePrecip &&
    (isStage2Saturation ||
      spreadF <= 2.0 ||
      (rawAvgWindMph <= 5.5 &&
        solarRadiationWm2 < 120 &&
        (spreadF <= basin.fogSpreadThresholdF || cloudBaseFt < 650)));
  const isActiveFog = !isActivePrecip && (spreadF <= 2.0 || fogRisk);

  // 4-State Boundary Layer classification (exact Android parity):
  // 1. Saturated / Fog Layer (Spread <= 2.0°F or Active Fog / Active Precip)
  // 2. Surface Cold-Pool Inversion (Valley Cold Pool active with radiational cooling)
  // 3. Capped / Stable Layer (Nighttime or Overcast with Raw Avg < 5.0 mph and Spread > 2.0°F)
  // 4. Well-Mixed Boundary Layer (Daytime solar >= 50 W/m² or breezy mixing Raw >= 5.0 / 10m >= 8.0 mph)
  const resolved10mAvg =
    est10mAvgWindMph ??
    estimateOpenTerrainWind(rawAvgWindMph, rawAvgWindMph, windDirectionDeg, 1.0, siteCalibration, true)
      .estSustainedMph;
  const isNightOrDark = skyCover ? skyCover.isNight : solarRadiationWm2 < 25;
  const isOvercastSky = skyCover
    ? !skyCover.isNight && (skyCover.clearSkyRatio ?? 1) < 0.45
    : false;
  const isBreezyMixed = rawAvgWindMph >= 5.0 || resolved10mAvg >= 8.0;

  let boundaryLayerState: BoundaryLayerState;
  if (spreadF <= 2.0 || isActiveFog || isActivePrecip) {
    boundaryLayerState = BoundaryLayerState.SATURATED_FOG_LAYER;
  } else if (isColdPoolActive) {
    boundaryLayerState = BoundaryLayerState.SURFACE_COLD_POOL_INVERSION;
  } else if ((isNightOrDark || isOvercastSky) && rawAvgWindMph < 5.0 && spreadF > 2.0 && !isBreezyMixed) {
    boundaryLayerState = BoundaryLayerState.CAPPED_STABLE_LAYER;
  } else if (solarRadiationWm2 >= 50 || isBreezyMixed) {
    boundaryLayerState = BoundaryLayerState.WELL_MIXED_BOUNDARY_LAYER;
  } else {
    boundaryLayerState =
      rawAvgWindMph < 5.0 && spreadF > 2.0
        ? BoundaryLayerState.CAPPED_STABLE_LAYER
        : BoundaryLayerState.WELL_MIXED_BOUNDARY_LAYER;
  }
  const boundaryLayerLabel = boundaryLayerLabelForState(boundaryLayerState);

  // Determine physical cooling regime synced with the 4-state boundary layer
  let coolingRegime: CoolingRegime;
  let coolingRegimeLabel: string;
  if (isActivePrecip) {
    coolingRegime = CoolingRegime.SATURATED_EVAPORATIVE;
    coolingRegimeLabel =
      deltaTF >= 2.0 ? 'Evaporative Precip Cooling' : 'Saturated / Evaporative Cooling';
  } else if (isStage2Saturation) {
    coolingRegime = CoolingRegime.VALLEY_COLD_POOL;
    coolingRegimeLabel = isFrostTempEligible
      ? 'Valley Cold Pool • Fog / Frost Risk'
      : 'Valley Cold Pool • Fog';
  } else if (isColdPoolActive) {
    coolingRegime = CoolingRegime.VALLEY_COLD_POOL;
    coolingRegimeLabel = 'Surface Cold-Pool Inversion';
  } else if (isColdAirAdvection) {
    coolingRegime = CoolingRegime.COLD_AIR_ADVECTION;
    coolingRegimeLabel = 'Post-Frontal Cold Advection';
  } else if (boundaryLayerState === BoundaryLayerState.SATURATED_FOG_LAYER) {
    coolingRegime = CoolingRegime.SATURATED_EVAPORATIVE;
    coolingRegimeLabel = 'Saturated / Fog Layer';
  } else if (boundaryLayerState === BoundaryLayerState.CAPPED_STABLE_LAYER) {
    coolingRegime = CoolingRegime.RADIATIONAL_COOLING;
    coolingRegimeLabel = 'Capped / Stable Layer';
  } else {
    coolingRegime = CoolingRegime.MIXED_BOUNDARY;
    coolingRegimeLabel = 'Well-Mixed Boundary Layer';
  }

  // Surface Hazard (Black Ice / Frost) scaled proportionally by Valley Cold Pool depth
  // Strictly gate Frost Advisory on Air Temp <= 36.0°F or Wet Bulb <= 34.0°F
  let surfaceHazard = SurfaceHazardRisk.NONE;
  const wetGround = rainAccum12HrIn >= 0.02 || isActivePrecip;
  if (wetGround && (airTempF <= 33.0 || (isColdPoolActive && effectiveSurfaceTempF <= 31.8))) {
    surfaceHazard = SurfaceHazardRisk.BLACK_ICE;
  } else if (
    !isActivePrecip &&
    isFrostTempEligible &&
    solarRadiationWm2 < 80 &&
    rawAvgWindMph <= (basin.enabled ? basin.effectiveCalmWindMph + 0.5 : 5.5) &&
    spreadF <= (basin.enabled ? basin.effectiveDewPointSpreadF + 0.5 : 4.5) &&
    dewPointF <= 35.0 &&
    (airTempF <= Math.min(36.0, basin.frostAirTempCutoffF) || effectiveSurfaceTempF <= 33.5)
  ) {
    surfaceHazard = SurfaceHazardRisk.FROST;
  }

  // Upper-Air 850 hPa / 925 hPa & Freezing Level verification (Open-Meteo) with surface-trend offline fallback
  const hasUpperAir =
    upperAirData != null &&
    Number.isFinite(upperAirData.temp850hPaF) &&
    Number.isFinite(upperAirData.temp925hPaF) &&
    Number.isFinite(upperAirData.freezingLevelFt);
  const maxAloftF = hasUpperAir
    ? Math.max(upperAirData.temp850hPaF, upperAirData.temp925hPaF)
    : null;
  const isSurfaceSubFreezing = airTempF <= 32.0 || wetBulbTempF <= 32.0;

  const isUpperAirPureSubFreezing =
    hasUpperAir &&
    isSurfaceSubFreezing &&
    upperAirData.temp850hPaF <= 32.0 &&
    upperAirData.temp925hPaF <= 32.0;
  const isUpperAirMarginalWarmNose =
    hasUpperAir &&
    isSurfaceSubFreezing &&
    maxAloftF != null &&
    maxAloftF > 32.0 &&
    maxAloftF <= 35.5;
  const isUpperAirStrongWarmNose =
    hasUpperAir && isSurfaceSubFreezing && maxAloftF != null && maxAloftF > 35.5;

  const upperAirSummaryLine = (() => {
    if (!hasUpperAir || maxAloftF == null) return null;
    const avgAloftF = (upperAirData.temp850hPaF + upperAirData.temp925hPaF) / 2;
    const estSlrLabel =
      maxAloftF > 35.5
        ? isSurfaceSubFreezing
          ? 'Glaze (Ice)'
          : 'N/A (Rain)'
        : maxAloftF > 32.0
        ? 'Wintry Mix'
        : avgAloftF <= 16.0
        ? '15:1'
        : avgAloftF <= 20.0
        ? '14:1'
        : avgAloftF <= 24.0
        ? '13:1'
        : avgAloftF <= 28.0
        ? '12:1'
        : '10:1';
    return `Aloft (850/925): ${upperAirData.temp850hPaF.toFixed(1)}°/${upperAirData.temp925hPaF.toFixed(1)}°F • Frz Lvl: ${Math.max(0, Math.round(upperAirData.freezingLevelFt)).toLocaleString()} ft • Est. SLR: ${estSlrLabel}`;
  })();

  // Refined Cold-Pool P-Type Warm-Nose Gate:
  // When Open-Meteo 850/925 hPa upper-air data is available and surface is sub-freezing,
  // verify actual column temperatures directly. Otherwise fall back to the surface-trend heuristic.
  const isDammingFlow = isAngleInSector(windDirectionDeg, 22.5, 157.5); // NNE / NE / E / SE
  const hasFallingPressure = pressureDelta3HrInHg <= -0.03 || pressureDelta1HrInHg <= -0.02;
  const hasWarmMoistAdvection =
    dewPointDelta3HrF >= 2.0 ||
    (isDammingFlow && tempDelta3HrF >= 1.5 && airTempF <= 32.0 && airTempF >= 24.0);
  const surfaceWarmNoseHeuristicOpen = hasFallingPressure || hasWarmMoistAdvection;
  const warmNoseGateOpen =
    hasUpperAir && isSurfaceSubFreezing
      ? isUpperAirMarginalWarmNose || isUpperAirStrongWarmNose
      : surfaceWarmNoseHeuristicOpen;

  const coldPoolTrappingActive =
    basin.enabled &&
    (isColdPoolActive || (airTempF <= 33.5 && rawAvgWindMph <= basin.effectiveCalmWindMph));
  const phaseAirTempF = coldPoolTrappingActive
    ? airTempF - basin.basinCoolingOffsetF * 0.35
    : airTempF;
  const phaseWetBulbF = coldPoolTrappingActive
    ? wetBulbTempF - basin.basinCoolingOffsetF * 0.25
    : wetBulbTempF;

  // Post-Frontal Graupel / Trace Frozen Mix signature (36.0°F–40.5°F, Wet Bulb <= 37.5°F)
  const effectiveGustMph = Math.max(peakGustMph, rawAvgWindMph);
  const hasPostFrontalColdAirAloft =
    isColdAirAdvection ||
    frontalBoundary?.regime === FrontalRegime.COLD_FRONT ||
    frontalBoundary?.regime === FrontalRegime.OCCLUDED_FRONT ||
    squallLineActive ||
    (effectiveGustMph >= 12.0 && cloudBaseFt < 1500);

  const isPostFrontalGraupelRisk =
    airTempF >= 36.0 &&
    airTempF <= 40.5 &&
    wetBulbTempF <= 37.5 &&
    hasPostFrontalColdAirAloft;

  // Derive RH when caller didn't pass relativeHumidityPct explicitly
  const resolvedRhPct =
    relativeHumidityPct != null && Number.isFinite(relativeHumidityPct)
      ? clamp(relativeHumidityPct, 0, 100)
      : clamp(100 - 5 * spreadF, 5, 100);

  // Strictly waterfront-gated (Open-Water sector <= 5 km) Lake-Effect Snow Band Risk
  const lakeEffectEval = evaluateLakeEffectSnowBand({
    siteCalibration,
    airTempF,
    wetBulbTempF,
    relativeHumidityPct: resolvedRhPct,
    cloudBaseFt,
    windDirectionDeg,
    est10mWindMph: Math.max(resolved10mAvg, peakGustMph),
    isActivePrecip,
    isColdAirAdvection,
  });
  const lakeEffectSnowRisk = lakeEffectEval.active;
  const lakeEffectSnowSummary = lakeEffectEval.active ? lakeEffectEval.summary : null;

  let potentialPhaseLabel = 'Pure Rain';
  let isWintryPotential = false;
  let isFreezingPotential = false;

  if (isUpperAirStrongWarmNose) {
    potentialPhaseLabel = 'Freezing Rain / Glaze';
    isWintryPotential = true;
    isFreezingPotential = true;
  } else if (isUpperAirMarginalWarmNose) {
    potentialPhaseLabel = 'Wintry Mix (Snow / Sleet / Freezing Rain)';
    isWintryPotential = true;
    isFreezingPotential = true;
  } else if (isUpperAirPureSubFreezing) {
    potentialPhaseLabel = 'Snow / Freezing Profile';
    isWintryPotential = true;
    isFreezingPotential = true;
  } else if (
    !hasUpperAir &&
    airTempF <= 32.0 &&
    warmNoseGateOpen &&
    (coldPoolTrappingActive || wetBulbTempF > 32.0 || isDammingFlow)
  ) {
    potentialPhaseLabel = 'Freezing Rain / Glaze';
    isWintryPotential = true;
    isFreezingPotential = true;
  } else if (phaseAirTempF <= 32.5 && phaseWetBulbF <= 32.0) {
    potentialPhaseLabel = 'Snow / Freezing Profile';
    isWintryPotential = true;
    isFreezingPotential = true;
  } else if (phaseAirTempF <= 35.5 && phaseWetBulbF <= 33.2) {
    potentialPhaseLabel = 'Wintry Mix / Sleet Risk';
    isWintryPotential = true;
    isFreezingPotential = phaseAirTempF <= 33.2;
  } else if (isPostFrontalGraupelRisk) {
    potentialPhaseLabel = 'Cold Rain / Graupel Mix';
    isWintryPotential = false;
    isFreezingPotential = false;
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

    if (isUpperAirStrongWarmNose && maxAloftF != null && upperAirData) {
      sentences.push(
        `Warm nose aloft (${maxAloftF.toFixed(1)}°F > 32°F) is overrunning the ${
          isColdPoolActive || basin.enabled ? 'trapped valley cold pool' : 'sub-freezing surface layer'
        } (${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F), creating high glaze/black-ice risk if precipitation arrives before surface air mixes out — snow is unlikely unless 925 hPa cools below 35°F.`
      );
    } else if (isUpperAirMarginalWarmNose && maxAloftF != null && upperAirData) {
      sentences.push(
        `Marginal warm nose aloft (${maxAloftF.toFixed(1)}°F) over sub-freezing surface (${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F) favors Wintry Mix (Snow / Sleet / Freezing Rain); dynamic wet-bulb cooling in heavier bands can flip mix to wet snow.`
      );
    } else if (potentialPhaseLabel === 'Freezing Rain / Glaze') {
      sentences.push(
        `Sub-freezing cold pool (${airTempF.toFixed(1)}°F) with active warm-nose / overrunning signature (${hasFallingPressure ? `falling ${pressureDelta3HrInHg.toFixed(2)} inHg/3h` : 'warm-air/moisture advection'}) creates Freezing Rain / Glaze hazard.`
      );
    } else if (potentialPhaseLabel === 'Snow / Freezing Profile') {
      if ((isUpperAirPureSubFreezing || airTempF <= 32.0) && !warmNoseGateOpen && !isActivePrecip) {
        sentences.push(
          `Clear / steady-pressure sub-freezing column (Air ${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F) supports frost/freeze or snow profile — no warm-nose glaze advection detected.`
        );
      } else {
        sentences.push(
          `Sub-freezing column (Air ${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F) supports snow or frozen accumulation with black-ice hazard on untreated surfaces.`
        );
      }
    } else if (potentialPhaseLabel.startsWith('Wintry Mix')) {
      sentences.push(
        `Marginal wintry profile (Air ${airTempF.toFixed(1)}°F, Wet Bulb ${wetBulbTempF.toFixed(1)}°F). Evaporative cooling potential (ΔT ${deltaTF.toFixed(1)}°F) can pull near-surface temperatures toward freezing during heavier bursts.`
      );
    } else if (
      potentialPhaseLabel === 'Cold Rain / Graupel Mix' ||
      potentialPhaseLabel === 'Cold Rain'
    ) {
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
        `Active haptic rain (${rainRateInHr.toFixed(2)} in/hr) places the surface in ${boundaryLayerLabel} mode.`
      );
    } else if (isStage2Saturation) {
      sentences.push(
        isFrostTempEligible
          ? `Stage 2 Valley Cold Pool • Fog / Frost Risk ACTIVE (GPS Δz +${Math.round(basin.reliefFt)} ft, spread ${spreadF.toFixed(1)}°F ≤ ${basin.effectiveDewPointSpreadF.toFixed(1)}°F): calm nocturnal drainage is driving -${activeFeelsLikeOffsetF.toFixed(1)}°F surface cold pooling with ground fog & frost potential.`
          : `Stage 2 Valley Cold Pool • Fog ACTIVE (GPS Δz +${Math.round(basin.reliefFt)} ft, spread ${spreadF.toFixed(1)}°F ≤ ${basin.effectiveDewPointSpreadF.toFixed(1)}°F): calm nocturnal drainage is driving -${activeFeelsLikeOffsetF.toFixed(1)}°F surface pooling with valley fog potential.`
      );
    } else if (isColdPoolActive) {
      sentences.push(
        `Stage 1 Surface Cold-Pool Inversion (GPS Δz +${Math.round(basin.reliefFt)} ft / +${Math.round(basin.reliefMeters)} m): calm night winds (${rawAvgWindMph.toFixed(1)} mph) are pooling dense cold air in the basin (-${activeFeelsLikeOffsetF.toFixed(1)}°F microclimate offset). Escalates to ${isFrostTempEligible ? 'Fog / Frost Risk' : 'Valley Cold Pool • Fog'} if spread drops ≤ ${basin.effectiveDewPointSpreadF.toFixed(1)}°F.`
      );
    } else if (boundaryLayerState === BoundaryLayerState.CAPPED_STABLE_LAYER) {
      sentences.push(
        `Capped / Stable Layer (${isOvercastSky ? 'overcast' : 'nocturnal'} light winds ${rawAvgWindMph.toFixed(1)} mph, spread ${spreadF.toFixed(1)}°F) limits vertical mixing.`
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

    if (isPostFrontalGraupelRisk) {
      sentences.push(
        'Steep post-frontal cold air aloft may mix brief graupel / ice pellets (5–10%) in passing showers.'
      );
    }

    if (lakeEffectSnowRisk && lakeEffectSnowSummary) {
      sentences.push(lakeEffectSnowSummary);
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
      isUpperAirStrongWarmNose && maxAloftF != null
        ? `Warm nose aloft (${maxAloftF.toFixed(1)}°F) overrunning sub-freezing surface (${airTempF.toFixed(1)}°F) — Freezing Rain / Glaze profile`
        : isUpperAirMarginalWarmNose && maxAloftF != null
        ? `Marginal warm nose aloft (${maxAloftF.toFixed(1)}°F) over sub-freezing surface (${airTempF.toFixed(1)}°F) — Wintry Mix profile`
        : surfaceHazard === SurfaceHazardRisk.BLACK_ICE
        ? `Sub-freezing surface (${airTempF.toFixed(1)}°F) over recent moisture (${rainAccum12HrIn.toFixed(2)} in / 12h)`
        : surfaceHazard === SurfaceHazardRisk.FROST
        ? isColdPoolActive
          ? `Valley Cold Pool • Fog / Frost Risk (Δz ${Math.round(basin.reliefFt)} ft · T ${airTempF.toFixed(1)}°F, Td ${dewPointF.toFixed(1)}°F)`
          : `${boundaryLayerLabel} (T ${airTempF.toFixed(1)}°F, Td ${dewPointF.toFixed(1)}°F) supports surface frost`
        : isStage2Saturation
        ? `${isFrostTempEligible ? 'Valley Cold Pool • Fog / Frost Risk' : 'Valley Cold Pool • Fog'} (Δz ${Math.round(basin.reliefFt)} ft · Spread ${spreadF.toFixed(1)}°F)`
        : isColdPoolActive
        ? `Surface Cold-Pool Inversion (Δz ${Math.round(basin.reliefFt)} ft · Calm ${rawAvgWindMph.toFixed(1)} mph · Spread ${spreadF.toFixed(1)}°F)`
        : isActiveFog
        ? `${boundaryLayerLabel} · Spread ${spreadF.toFixed(1)}°F supports ground fog`
        : pressureDelta3HrInHg <= -0.03
        ? `Falling pressure (${pressureDelta3HrInHg.toFixed(2)} inHg / 3h) · ${boundaryLayerLabel}`
        : `${boundaryLayerLabel} · Dew point spread ${spreadF.toFixed(1)}°F`;

    return {
      activePhase: PrecipitationPhase.DRY,
      label: 'Dry',
      shortLabel: 'DRY',
      potentialPhaseLabel,
      isWintryPotential,
      isFreezingPotential,
      warmNoseGateOpen,
      boundaryLayerState,
      boundaryLayerLabel,
      coolingRegime,
      coolingRegimeLabel,
      valleyColdPoolStage,
      valleyColdPoolBadgeLabel,
      valleyColdPoolPillLabel,
      dewPointSpreadF: spreadF,
      fogRisk,
      isActiveFog,
      basinReliefFt: basin.reliefFt,
      basinCoolingOffsetF: activeBasinCoolingF,
      valleyFeelsLikeOffsetF: activeFeelsLikeOffsetF,
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard,
      lakeEffectSnowRisk,
      lakeEffectSnowSummary,
      upperAirData: hasUpperAir ? upperAirData : null,
      upperAirSummaryLine,
      rationale,
      transitionForecast,
    };
  }

  // ACTIVE PRECIPITATION PHASE CLASSIFICATION
  const baseFields = {
    potentialPhaseLabel,
    isWintryPotential,
    isFreezingPotential,
    warmNoseGateOpen,
    boundaryLayerState,
    boundaryLayerLabel,
    coolingRegime,
    coolingRegimeLabel,
    valleyColdPoolStage: ValleyColdPoolStage.INACTIVE,
    valleyColdPoolBadgeLabel: null,
    valleyColdPoolPillLabel: null,
    dewPointSpreadF: spreadF,
    fogRisk: false,
    isActiveFog: false,
    basinReliefFt: basin.reliefFt,
    basinCoolingOffsetF: 0,
    valleyFeelsLikeOffsetF: 0,
    cloudBaseStatus,
    cloudBaseFt,
    lakeEffectSnowRisk,
    lakeEffectSnowSummary,
    upperAirData: hasUpperAir ? upperAirData : null,
    upperAirSummaryLine,
    transitionForecast,
  };

  // Upper-air verified column checks for sub-freezing surface
  if (isUpperAirStrongWarmNose && maxAloftF != null) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.FREEZING_RAIN,
      label: 'Freezing Rain / Glaze',
      shortLabel: 'FZRA',
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Sub-freezing surface (${airTempF.toFixed(1)}°F) beneath ${maxAloftF.toFixed(1)}°F warm nose aloft (Tw ${wetBulbTempF.toFixed(1)}°F) — high glaze risk`,
    };
  }

  if (isUpperAirMarginalWarmNose && maxAloftF != null) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.WINTRY_MIX,
      label: 'Wintry Mix',
      shortLabel: 'MIX',
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Marginal warm nose aloft (${maxAloftF.toFixed(1)}°F) over sub-freezing surface (${airTempF.toFixed(1)}°F · Tw ${wetBulbTempF.toFixed(1)}°F) — dynamic cooling in heavier bands can flip mix to wet snow`,
    };
  }

  if (isUpperAirPureSubFreezing && upperAirData) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.SNOW,
      label: 'Snow',
      shortLabel: 'SNOW',
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Pure sub-freezing column (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F · 850/925 hPa ${upperAirData.temp850hPaF.toFixed(1)}°/${upperAirData.temp925hPaF.toFixed(1)}°F)`,
    };
  }

  // Offline fallback: Warm-Nose Gate strictly required for Freezing Rain / Glaze
  if (
    !hasUpperAir &&
    airTempF <= 32.0 &&
    warmNoseGateOpen &&
    (coldPoolTrappingActive || wetBulbTempF > 32.0 || isDammingFlow)
  ) {
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.FREEZING_RAIN,
      label: 'Freezing Rain / Glaze',
      shortLabel: 'FZRA',
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Sub-freezing surface (${airTempF.toFixed(1)}°F) beneath active warm-nose advection / falling pressure (Tw ${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  if (phaseAirTempF <= 32.2 && phaseWetBulbF <= 32.0) {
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
    const isActiveLightGraupel =
      isPostFrontalGraupelRisk && (rainRateInHr <= 0.15 || isHapticPrecipOnsetActive);
    return {
      ...baseFields,
      activePhase: PrecipitationPhase.COLD_RAIN,
      label: isActiveLightGraupel ? 'Cold Rain / Brief Graupel' : 'Cold Rain',
      shortLabel: isActiveLightGraupel ? 'COLD RAIN / GRAUPEL' : 'COLD RAIN',
      surfaceHazard,
      rationale: isActiveLightGraupel
        ? `Post-frontal cold air aloft with chilly light showers (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F) — brief graupel / ice pellets possible`
        : `Saturated / evaporative cooling with chilly liquid rain (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F)`,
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
  squallLineActive?: boolean;
  lowLevelShearWatchActive?: boolean;
  heavyRainWatchActive?: boolean;
  elevatedWindWatchActive?: boolean;
  gustyConditionsActive?: boolean;
  approachingSystemActive?: boolean;
  activeSystemBreakActive?: boolean;
  severeConvectiveActive?: boolean;
  tropicalHurricaneForceActive?: boolean;
  tropicalStormWatchActive?: boolean;
  seaLakeBreezeActive?: boolean;
  downslopeWarmingActive?: boolean;
  lakeEffectSnowActive?: boolean;
}): StormConditionLevel {
  const {
    gustTriggered,
    lightningTriggered,
    pressureFallWatchActive,
    phaseAnalysis,
    liveRainRateInHr,
    isHapticPrecipOnsetActive,
    frontalRegime = FrontalRegime.NONE,
    squallLineActive = false,
    lowLevelShearWatchActive = false,
    heavyRainWatchActive = false,
    elevatedWindWatchActive = false,
    gustyConditionsActive = false,
    approachingSystemActive = false,
    activeSystemBreakActive = false,
    severeConvectiveActive = false,
    tropicalHurricaneForceActive = false,
    tropicalStormWatchActive = false,
    seaLakeBreezeActive = false,
    downslopeWarmingActive = false,
    lakeEffectSnowActive = false,
  } = params;

  // Tier 1: Severe Alerts
  if (
    severeConvectiveActive ||
    tropicalHurricaneForceActive ||
    gustTriggered ||
    lightningTriggered ||
    squallLineActive ||
    lowLevelShearWatchActive ||
    phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN
  ) {
    return StormConditionLevel.WARNING;
  }

  // Tier 2: Active Precipitation, Active System Break, Watches & Incoming Systems
  if (
    tropicalStormWatchActive ||
    heavyRainWatchActive ||
    liveRainRateInHr > 0.0005 ||
    isHapticPrecipOnsetActive ||
    activeSystemBreakActive ||
    elevatedWindWatchActive ||
    gustyConditionsActive ||
    seaLakeBreezeActive ||
    downslopeWarmingActive ||
    lakeEffectSnowActive ||
    approachingSystemActive ||
    pressureFallWatchActive ||
    isFrontalPassageRegime(frontalRegime)
  ) {
    return StormConditionLevel.WATCH;
  }

  // Tier 3: Advisories (Active Fog Advisory)
  if (phaseAnalysis.isActiveFog || phaseAnalysis.fogRisk) {
    return StormConditionLevel.ADVISORY;
  }

  // Tier 4: All Clear (with any co-active surface hazards surfaced as pills + marquee subtext)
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

/**
 * WMO SYNOP Code Table 0200 (Characteristic of barometric tendency over past 3 hours).
 */
export function classifyWmoPressureTendency(
  allObservations24h: StormObservation[],
  pressureDelta3HrInHg: number,
  pressureDelta1HrInHg: number,
  refTimeMs: number
): WmoPressureTendency {
  const valid = allObservations24h.filter((o) => isValidBarometerInHg(o.pressureInHg));
  if (valid.length < 3) {
    return EMPTY_WMO_PRESSURE_TENDENCY;
  }

  const latest = valid[valid.length - 1];
  const obs3h = valid.find((o) => o.timestampMs >= refTimeMs - 3 * 3600_000 - 15 * 60_000);
  const obsMid = valid.find((o) => o.timestampMs >= refTimeMs - 1.5 * 3600_000 - 15 * 60_000);

  if (!obs3h || !obsMid || latest.timestampMs - obs3h.timestampMs < 45 * 60_000) {
    return {
      code: 4,
      label: 'WMO 4 · Steady',
      shortLabel: 'Steady',
      detail: 'Building 3-hour barometric baseline',
    };
  }

  const d1 = obsMid.pressureInHg - obs3h.pressureInHg;
  const d2 = latest.pressureInHg - obsMid.pressureInHg;
  const eps = 0.015;

  if (pressureDelta3HrInHg >= eps) {
    if (d1 < -eps && d2 > eps) {
      return {
        code: 0,
        label: 'WMO 0 · Falling then rising',
        shortLabel: 'Fall → Rise',
        detail: 'Trough passage with post-frontal pressure recovery',
      };
    }
    if (d1 > eps && Math.abs(d2) <= eps) {
      return {
        code: 1,
        label: 'WMO 1 · Rising then steady',
        shortLabel: 'Rise → Steady',
        detail: 'High-pressure ridge building and leveling off',
      };
    }
    if (d2 > d1 + eps || pressureDelta1HrInHg >= 0.03) {
      return {
        code: 3,
        label: 'WMO 3 · Rising more rapidly',
        shortLabel: 'Rapid Rise',
        detail: 'Accelerating barometric climb behind departing system',
      };
    }
    return {
      code: 2,
      label: 'WMO 2 · Rising steadily',
      shortLabel: 'Steady Rise',
      detail: 'Consistent barometric rise over the past 3 hours',
    };
  }

  if (pressureDelta3HrInHg <= -eps) {
    if (d1 > eps && d2 < -eps) {
      return {
        code: 5,
        label: 'WMO 5 · Rising then falling',
        shortLabel: 'Rise → Fall',
        detail: 'Ridge cresting as incoming low-pressure wave arrives',
      };
    }
    if (d1 < -eps && Math.abs(d2) <= eps) {
      return {
        code: 6,
        label: 'WMO 6 · Falling then steady',
        shortLabel: 'Fall → Steady',
        detail: 'Barometric drop leveling near trough axis',
      };
    }
    if (d2 < d1 - eps || pressureDelta1HrInHg <= -0.03) {
      return {
        code: 8,
        label: 'WMO 8 · Falling more rapidly',
        shortLabel: 'Rapid Fall',
        detail: 'Accelerating cyclonic drop — intensifying gradient',
      };
    }
    return {
      code: 7,
      label: 'WMO 7 · Falling steadily',
      shortLabel: 'Steady Fall',
      detail: 'Consistent pre-frontal barometric descent over 3 hours',
    };
  }

  if (d1 > eps && d2 < -eps) {
    return {
      code: 5,
      label: 'WMO 5 · Rising then falling',
      shortLabel: 'Rise → Fall',
      detail: 'Subtle ridge peak transitioning to gentle fall',
    };
  }
  if (d1 < -eps && d2 > eps) {
    return {
      code: 0,
      label: 'WMO 0 · Falling then rising',
      shortLabel: 'Fall → Rise',
      detail: 'Shallow trough minimum rebounding slightly',
    };
  }

  return {
    code: 4,
    label: 'WMO 4 · Steady',
    shortLabel: 'Steady',
    detail: 'Minimal barometric change over the past 3 hours',
  };
}

/**
 * Shared 1-hour rolling peak gust computation used by both Dashboard -> Est. Open-Terrain Wind (10m)
 * and Storm Center (1h) so 10m Peak Gust matches identically across both tabs.
 */
export interface RollingPeakGustLiveTickInput {
  avg1mMph: number;
  gustMph: number;
  directionDeg: number;
  peakGustDirectionDeg?: number;
  peakGustTimestampMs?: number;
  lastUpdatedMs: number;
}

/**
 * Unified rolling peak gust tracker shared by BOTH the 1-hour Open-Terrain Peak Gust card
 * and the 30-minute top Active Storm Alert marquee so both evaluate every 1-minute obs_st
 * and 3-second rapid_wind gust through the exact same 10m open-terrain transfer pipeline.
 */
export function computeRollingPeakGustWindow(params: {
  allObservations24h: StormObservation[];
  rapidWindSpikes?: RapidWindGustSpike[];
  liveTick?: RollingPeakGustLiveTickInput | null;
  windowMs: number;
  siteCalibration?: SiteCalibrationConfig;
  openTerrainTrim?: number;
  nowMs?: number;
}): Rolling1hPeakGustSummary {
  const {
    allObservations24h,
    rapidWindSpikes = [],
    liveTick = null,
    windowMs,
    siteCalibration = DEFAULT_SITE_CALIBRATION,
    openTerrainTrim = 1.0,
    nowMs = Date.now(),
  } = params;

  const cutoffMs = nowMs - Math.max(60_000, windowMs);
  const obsInWindow = allObservations24h.filter((o) => o.timestampMs >= cutoffMs);

  let rawPeakGustMph = 0;
  let rawPeakDirectionDeg = 0;
  let rawPeakTimestampMs: number | null = null;
  let est10mForRawPeakMph = 0;
  let est10mPeakGustMph = 0;
  let est10mPeakDirectionDeg = 0;
  let est10mPeakTimestampMs: number | null = null;
  let rawGustForEstPeakMph = 0;

  for (const o of obsInWindow) {
    const est = estimateOpenTerrainWind(
      o.avgMph,
      o.gustMph,
      o.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (
      o.gustMph > rawPeakGustMph ||
      (rawPeakTimestampMs === null && o.gustMph >= rawPeakGustMph)
    ) {
      rawPeakGustMph = o.gustMph;
      rawPeakDirectionDeg = o.directionDeg;
      rawPeakTimestampMs = o.timestampMs;
      est10mForRawPeakMph = est.estPeakGustMph;
    }
    if (
      est.estPeakGustMph > est10mPeakGustMph ||
      (est10mPeakTimestampMs === null && est.estPeakGustMph >= est10mPeakGustMph)
    ) {
      est10mPeakGustMph = est.estPeakGustMph;
      est10mPeakDirectionDeg = o.directionDeg;
      est10mPeakTimestampMs = o.timestampMs;
      rawGustForEstPeakMph = o.gustMph;
    }
  }

  let spikeCount = 0;
  for (const spike of rapidWindSpikes) {
    if (spike.timestampMs < cutoffMs) continue;
    spikeCount++;
    const est = estimateOpenTerrainWind(
      spike.avgMph,
      spike.gustMph,
      spike.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (
      spike.gustMph > rawPeakGustMph ||
      (Math.abs(spike.gustMph - rawPeakGustMph) < 0.05 &&
        rawPeakTimestampMs != null &&
        Math.abs(spike.timestampMs - rawPeakTimestampMs) <= 65_000)
    ) {
      rawPeakGustMph = spike.gustMph;
      rawPeakDirectionDeg = spike.directionDeg;
      rawPeakTimestampMs = spike.timestampMs;
      est10mForRawPeakMph = est.estPeakGustMph;
    }
    if (
      est.estPeakGustMph > est10mPeakGustMph ||
      (Math.abs(est.estPeakGustMph - est10mPeakGustMph) < 0.05 &&
        est10mPeakTimestampMs != null &&
        Math.abs(spike.timestampMs - est10mPeakTimestampMs) <= 65_000)
    ) {
      est10mPeakGustMph = est.estPeakGustMph;
      est10mPeakDirectionDeg = spike.directionDeg;
      est10mPeakTimestampMs = spike.timestampMs;
      rawGustForEstPeakMph = spike.gustMph;
    }
  }

  let liveIncluded = 0;
  if (liveTick && liveTick.lastUpdatedMs > 0 && liveTick.gustMph > 0) {
    const liveTsMs = liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs;
    if (liveTsMs >= cutoffMs) {
      liveIncluded = 1;
      const liveDirDeg = liveTick.peakGustDirectionDeg ?? liveTick.directionDeg;
      const est = estimateOpenTerrainWind(
        liveTick.avg1mMph,
        liveTick.gustMph,
        liveDirDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      if (liveTick.gustMph > rawPeakGustMph || rawPeakTimestampMs === null) {
        rawPeakGustMph = liveTick.gustMph;
        rawPeakDirectionDeg = liveDirDeg;
        rawPeakTimestampMs = liveTsMs;
        est10mForRawPeakMph = est.estPeakGustMph;
      }
      if (est.estPeakGustMph > est10mPeakGustMph || est10mPeakTimestampMs === null) {
        est10mPeakGustMph = est.estPeakGustMph;
        est10mPeakDirectionDeg = liveDirDeg;
        est10mPeakTimestampMs = liveTsMs;
        rawGustForEstPeakMph = liveTick.gustMph;
      }
    }
  }

  return {
    rawPeakGustMph,
    rawPeakDirectionDeg,
    rawPeakTimestampMs,
    est10mPeakGustMph,
    est10mPeakDirectionDeg,
    est10mPeakTimestampMs,
    rawGustForEstPeakMph,
    est10mForRawPeakMph,
    sampleCount: obsInWindow.length + spikeCount + liveIncluded,
  };
}

export function computeRolling1hPeakGust(params: {
  allObservations24h: StormObservation[];
  rapidWindSpikes?: RapidWindGustSpike[];
  liveTick?: RollingPeakGustLiveTickInput | null;
  siteCalibration?: SiteCalibrationConfig;
  openTerrainTrim?: number;
  nowMs?: number;
}): Rolling1hPeakGustSummary {
  return computeRollingPeakGustWindow({
    ...params,
    windowMs: 3600_000,
  });
}

export function buildStormSummary(params: {
  allObservations24h: StormObservation[];
  interval: StormInterval;
  siteCalibration?: SiteCalibrationConfig;
  openTerrainTrim?: number;
  latitudeDeg?: number | null;
  longitudeDeg?: number | null;
  elevationMeters?: number | null;
  timezoneId?: string;
  recentStrikes: LightningStrikeEvent[];
  rapidWindSpikes?: RapidWindGustSpike[];
  lastPrecipOnsetMs: number | null;
  severeConvectiveRiskEnabled?: boolean;
  nowMs?: number;
}): StormTelemetrySummary {
  const {
    allObservations24h,
    interval,
    siteCalibration = DEFAULT_SITE_CALIBRATION,
    openTerrainTrim = 1.0,
    latitudeDeg = null,
    longitudeDeg = null,
    elevationMeters = siteCalibration.stationElevationMeters ?? null,
    timezoneId = '',
    recentStrikes,
    rapidWindSpikes = [],
    lastPrecipOnsetMs,
    severeConvectiveRiskEnabled = true,
    nowMs = Date.now(),
  } = params;

  const windowMs = stormIntervalHours(interval) * 3600_000;
  const cutoffMs = nowMs - windowMs;
  const obs12hCutoffMs = nowMs - 12 * 3600_000;

  const filtered = allObservations24h.filter((o) => o.timestampMs >= cutoffMs);
  const obs12h = allObservations24h.filter((o) => o.timestampMs >= obs12hCutoffMs);

  let committedPeakGustMph = 0;
  let peakGustDirectionDeg = 0;
  let peakGustTimestampMs: number | null = null;
  let peak10mGustMph = 0;
  let peak10mGustDirectionDeg = 0;
  let peak10mGustTimestampMs: number | null = null;
  let sumAvg = 0;
  let rainAccumIn = 0;
  let calibratedRainAccumBaseIn = 0;
  let lightningStrikeCount = 0;
  let closestStrikeMi: number | null = null;

  const windPoints: HistoryPoint[] = filtered.map((o) => {
    if (
      o.gustMph > committedPeakGustMph ||
      (peakGustTimestampMs === null && o.gustMph >= committedPeakGustMph)
    ) {
      committedPeakGustMph = o.gustMph;
      peakGustDirectionDeg = o.directionDeg;
      peakGustTimestampMs = o.timestampMs;
    }
    const est10m = estimateOpenTerrainWind(
      o.avgMph,
      o.gustMph,
      o.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (
      est10m.estPeakGustMph > peak10mGustMph ||
      (peak10mGustTimestampMs === null && est10m.estPeakGustMph >= peak10mGustMph)
    ) {
      peak10mGustMph = est10m.estPeakGustMph;
      peak10mGustDirectionDeg = o.directionDeg;
      peak10mGustTimestampMs = o.timestampMs;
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
      pressureInHg: isValidBarometerInHg(o.pressureInHg) ? o.pressureInHg : null,
      dewPointF: o.dewPointF,
    };
  });

  // Incorporate live 3-second rapid_wind spikes in the selected window for second-level NWS peak accuracy
  for (const spike of rapidWindSpikes) {
    if (spike.timestampMs < cutoffMs) continue;
    if (
      spike.gustMph > committedPeakGustMph ||
      (Math.abs(spike.gustMph - committedPeakGustMph) < 0.05 &&
        peakGustTimestampMs != null &&
        Math.abs(spike.timestampMs - peakGustTimestampMs) <= 65_000)
    ) {
      committedPeakGustMph = spike.gustMph;
      peakGustDirectionDeg = spike.directionDeg;
      peakGustTimestampMs = spike.timestampMs;
    }
    const est10mSpike = estimateOpenTerrainWind(
      spike.avgMph,
      spike.gustMph,
      spike.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );
    if (
      est10mSpike.estPeakGustMph > peak10mGustMph ||
      (Math.abs(est10mSpike.estPeakGustMph - peak10mGustMph) < 0.05 &&
        peak10mGustTimestampMs != null &&
        Math.abs(spike.timestampMs - peak10mGustTimestampMs) <= 65_000)
    ) {
      peak10mGustMph = est10mSpike.estPeakGustMph;
      peak10mGustDirectionDeg = spike.directionDeg;
      peak10mGustTimestampMs = spike.timestampMs;
    }
  }

  // Merge live WebSocket lightning strikes with historical REST obs_st lightning intervals
  const liveStrikesInWindow = recentStrikes.filter((s) => s.timestampMs >= cutoffMs);
  const mergedStrikes: LightningStrikeEvent[] = [...liveStrikesInWindow];

  for (const o of filtered) {
    if (o.lightningCount > 0 && o.lightningAvgDistanceMi != null && o.lightningAvgDistanceMi > 0) {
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

  const obs1h = allObservations24h.filter((o) => o.timestampMs >= nowMs - 3600_000);
  const obs3h = allObservations24h.filter((o) => o.timestampMs >= nowMs - 3 * 3600_000);
  const obs6h = allObservations24h.filter((o) => o.timestampMs >= nowMs - 6 * 3600_000);

  const rainAccum1HrIn = obs1h.reduce((acc, o) => acc + o.rainIntervalIn, 0);
  const rainAccum2HrIn = allObservations24h
    .filter((o) => o.timestampMs >= nowMs - 2 * 3600_000)
    .reduce((acc, o) => acc + o.rainIntervalIn, 0);
  const rainAccum3HrIn = obs3h.reduce((acc, o) => acc + o.rainIntervalIn, 0);
  const rainAccum6HrIn = obs6h.reduce((acc, o) => acc + o.rainIntervalIn, 0);
  const rainAccum12HrIn = obs12h.reduce((acc, o) => acc + o.rainIntervalIn, 0);

  const calibratedRainAccum1HrBaseIn = obs1h.reduce(
    (acc, o) => acc + calibrateRainIncrementBase(o.rainIntervalIn, o.rainRateInHr),
    0
  );
  const calibratedRainAccum3HrBaseIn = obs3h.reduce(
    (acc, o) => acc + calibrateRainIncrementBase(o.rainIntervalIn, o.rainRateInHr),
    0
  );
  const calibratedRainAccum6HrBaseIn = obs6h.reduce(
    (acc, o) => acc + calibrateRainIncrementBase(o.rainIntervalIn, o.rainRateInHr),
    0
  );
  const latest = filtered[filtered.length - 1] ?? allObservations24h[allObservations24h.length - 1];
  const earliest = filtered[0];

  // Track exact timestamp of most recent measurable rain for Stage 3 / Stage 4 lifecycle transitions
  let lastRainObsMs: number | null = null;
  for (let i = allObservations24h.length - 1; i >= 0; i--) {
    const o = allObservations24h[i];
    if (o.rainIntervalIn > 0 || o.rainRateInHr > 0.0005) {
      lastRainObsMs = o.timestampMs;
      break;
    }
  }
  const effectiveLastRainMs =
    lastPrecipOnsetMs != null && (lastRainObsMs == null || lastPrecipOnsetMs > lastRainObsMs)
      ? lastPrecipOnsetMs
      : lastRainObsMs;
  const minutesSinceLastRain =
    effectiveLastRainMs != null ? Math.max(0, (nowMs - effectiveLastRainMs) / 60_000) : null;

  // Live rain rate from last 5 minutes of raw obs_st[12] observations
  const fiveMinCutoff = nowMs - 5 * 60_000;
  const recentRainObs = allObservations24h.filter((o) => o.timestampMs >= fiveMinCutoff);
  const liveRainRateInHr =
    recentRainObs.length > 0
      ? recentRainObs.reduce((acc, o) => acc + o.rainRateInHr, 0) / recentRainObs.length
      : latest?.rainRateInHr ?? 0;

  const tenMinCutoff = nowMs - 10 * 60_000;
  const hasRecentRain10m = allObservations24h.some(
    (o) => o.timestampMs >= tenMinCutoff && (o.rainIntervalIn > 0 || o.rainRateInHr > 0.0005)
  );
  const isLivePrecipOnset =
    lastPrecipOnsetMs !== null && nowMs - lastPrecipOnsetMs <= 3 * 60_000;
  const isHapticPrecipOnsetActive =
    (lastPrecipOnsetMs !== null && nowMs - lastPrecipOnsetMs <= 10 * 60_000) || hasRecentRain10m;
  const isActiveHapticRain = liveRainRateInHr > 0.0005 || isLivePrecipOnset;
  const heavyRainWatchActive = liveRainRateInHr >= 0.25 || rainAccum1HrIn >= 0.40;

  // Multi-window barometric deltas (3h, 1h, 30m)
  const refTimeMs = latest?.timestampMs ?? nowMs;
  const obs3hRef = allObservations24h.find(
    (o) =>
      o.timestampMs >= refTimeMs - 3 * 3600_000 - 15 * 60_000 &&
      isValidBarometerInHg(o.pressureInHg)
  );
  const obs1hRefP = allObservations24h.find(
    (o) =>
      o.timestampMs >= refTimeMs - 3600_000 - 10 * 60_000 &&
      isValidBarometerInHg(o.pressureInHg)
  );

  const pressureDelta3HrInHg =
    latest &&
    isValidBarometerInHg(latest.pressureInHg) &&
    obs3hRef &&
    isValidBarometerInHg(obs3hRef.pressureInHg)
      ? latest.pressureInHg - obs3hRef.pressureInHg
      : 0;
  const pressureDelta1HrInHg =
    latest &&
    isValidBarometerInHg(latest.pressureInHg) &&
    obs1hRefP &&
    isValidBarometerInHg(obs1hRefP.pressureInHg)
      ? latest.pressureInHg - obs1hRefP.pressureInHg
      : 0;

  // Temp deltas (window, 3h)
  const tempDeltaF =
    latest?.airTempF != null && earliest?.airTempF != null
      ? latest.airTempF - earliest.airTempF
      : 0;
  const obs3hTempRef = allObservations24h.find(
    (o) => o.timestampMs >= refTimeMs - 3 * 3600_000 - 15 * 60_000 && o.airTempF != null
  );
  const tempDelta3HrF =
    latest?.airTempF != null && obs3hTempRef?.airTempF != null
      ? latest.airTempF - obs3hTempRef.airTempF
      : 0;

  // Dew point 1h & 3h deltas + narrowing check
  const obs1hRef = allObservations24h.find(
    (o) => o.timestampMs >= refTimeMs - 3600_000 - 10 * 60_000 && o.dewPointF != null
  );
  const obs3hDpRef = allObservations24h.find(
    (o) => o.timestampMs >= refTimeMs - 3 * 3600_000 - 15 * 60_000 && o.dewPointF != null
  );
  const dewPointDelta1HrF =
    latest?.dewPointF != null && obs1hRef?.dewPointF != null
      ? latest.dewPointF - obs1hRef.dewPointF
      : 0;
  const dewPointDelta3HrF =
    latest?.dewPointF != null && obs3hDpRef?.dewPointF != null
      ? latest.dewPointF - obs3hDpRef.dewPointF
      : 0;

  const currentSpread =
    latest?.airTempF != null && latest?.dewPointF != null ? latest.airTempF - latest.dewPointF : 20;
  const prevSpread =
    obs1hRef?.airTempF != null && obs1hRef?.dewPointF != null
      ? obs1hRef.airTempF - obs1hRef.dewPointF
      : currentSpread;
  const isDewPointSpreadNarrowing = currentSpread <= 6.0 && prevSpread - currentSpread >= 1.5;

  // Winter-aware sky cover & continuous overcast duration (15+ min gate)
  const latestSkyCover =
    latest != null
      ? estimateSkyCover({
          solarRadiationWm2: latest.solarRadiationWm2 ?? 0,
          timestampMs: latest.timestampMs,
          latitudeDeg,
          longitudeDeg,
          timezoneId,
          elevationMeters,
        })
      : { label: 'Night', clearSkyRatio: null, isNight: true };

  const overcastContinuousMinutes = computeContinuousOvercastMinutes({
    allObservations24h,
    latitudeDeg,
    longitudeDeg,
    elevationMeters,
    timezoneId,
  });

  const currentCloudBaseFt = Math.max(0, Math.round((Math.max(0, currentSpread) / 4.4) * 1000));

  // Stage 1: Day & Night Approaching System Detector (strictly requires 0.00 in raw rain in past 2h)
  const hasMeasurableRain2Hr = rainAccum2HrIn >= 0.001;
  const approachingSystem =
    latest != null
      ? evaluateApproachingSystem({
          pressureInHg: latest.pressureInHg,
          pressureDelta3HrInHg,
          pressureDelta1HrInHg,
          dewPointSpreadF: Math.max(0, currentSpread),
          cloudBaseFt: currentCloudBaseFt,
          overcastContinuousMinutes,
          skyCover: latestSkyCover,
          timestampMs: latest.timestampMs,
          timezoneId,
          hasMeasurableRain2Hr,
        })
      : { ...EMPTY_APPROACHING_SYSTEM };

  // 4-Stage Storm System Lifecycle (Approaching -> Active Precip -> Break in Precip -> Clean Departure)
  const stormLifecycle =
    latest != null
      ? evaluateStormSystemLifecycle({
          liveRainRateInHr,
          isLivePrecipOnset,
          rainAccum2HrIn,
          minutesSinceLastRain,
          pressureInHg: latest.pressureInHg,
          pressureDelta3HrInHg,
          pressureDelta1HrInHg,
          dewPointSpreadF: Math.max(0, currentSpread),
          cloudBaseFt: currentCloudBaseFt,
          overcastContinuousMinutes,
          skyCover: latestSkyCover,
          approachingSystem,
        })
      : { ...EMPTY_STORM_LIFECYCLE };

  // Sheltered-station Squall Line / Gust Front & Gusty Conditions / Low-Level Shear Watch
  const squallLine = evaluateSquallLine({
    allObservations24h,
    openTerrainTrim,
    siteCalibration,
    nowMs: refTimeMs,
  });

  const gustyConditions = evaluateGustyConditions({
    allObservations24h,
    openTerrainTrim,
    siteCalibration,
    windShift30mDeg: squallLine.windShift30mDeg,
    nowMs: refTimeMs,
  });

  // Complete 6-type Frontal & Air-Mass Boundary Detector
  const isOvercastNow =
    overcastContinuousMinutes >= 15 ||
    (!latestSkyCover.isNight && (latestSkyCover.clearSkyRatio ?? 1) < 0.45);
  const isWetNow = isActiveHapticRain || rainAccumIn >= 0.01 || currentSpread <= 4.0;

  const frontalBoundary = analyzeFrontalBoundary({
    windowObservations: filtered,
    allObservations24h,
    interval,
    pressureDelta3HrInHg,
    pressureDelta1HrInHg,
    openTerrainTrim,
    siteCalibration,
    isOvercast: isOvercastNow,
    isWetConditions: isWetNow,
    skyCover: latestSkyCover,
    currentPressureInHg: latest?.pressureInHg,
    approachingSystem,
  });

  // Two-Stage Valley Cold Pool evaluation
  const coldPoolEval =
    latest != null
      ? evaluateValleyColdPoolStage({
          siteCalibration,
          solarRadiationWm2: latest.solarRadiationWm2 ?? 0,
          sustainedWindMph: latest.avgMph,
          dewPointSpreadF: Math.max(0, currentSpread),
          isActiveHapticRain,
        })
      : { stage: ValleyColdPoolStage.INACTIVE, basin: computeValleyBasinSensitivity(siteCalibration) };

  const valleyColdPoolStage = coldPoolEval.stage;
  const isValleyColdPool = valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE;

  // Cold Air Advection detection
  const isColdAirAdvection =
    (tempDeltaF <= -4.0 && (latest?.avgMph ?? 0) >= 8.0 && pressureDelta3HrInHg >= 0.03) ||
    ((frontalBoundary.regime === FrontalRegime.COLD_FRONT ||
      frontalBoundary.regime === FrontalRegime.DRY_FRONT) &&
      tempDeltaF <= -3.0);

  const wmoPressureTendency = classifyWmoPressureTendency(
    allObservations24h,
    pressureDelta3HrInHg,
    pressureDelta1HrInHg,
    refTimeMs
  );

  // Domain-gated Microclimate & Extreme Weather Detectors:
  // 1. Waterfront Sea Breeze / Lake Breeze Front (strictly gated on Open-Water sector <= 2 km)
  const seaLakeBreeze = evaluateSeaLakeBreeze({
    allObservations24h,
    siteCalibration,
    openTerrainTrim,
    nowMs: refTimeMs,
  });

  // 2. Lake-Effect Snow Band Risk (strictly gated on Open-Water sector <= 5 km)
  const latestEst10m =
    latest != null
      ? estimateOpenTerrainWind(
          latest.avgMph,
          latest.gustMph,
          latest.directionDeg,
          openTerrainTrim,
          siteCalibration,
          true
        )
      : null;
  const lakeEffectSnow =
    latest != null && latest.airTempF != null && latest.wetBulbTempF != null && latestEst10m != null
      ? evaluateLakeEffectSnowBand({
          siteCalibration,
          airTempF: latest.airTempF,
          wetBulbTempF: latest.wetBulbTempF,
          relativeHumidityPct: latest.relativeHumidityPct ?? clamp(100 - 5 * currentSpread, 5, 100),
          cloudBaseFt: currentCloudBaseFt,
          windDirectionDeg: latest.directionDeg,
          est10mWindMph: Math.max(latestEst10m.estSustainedMph, latestEst10m.estPeakGustMph),
          isActivePrecip: isActiveHapticRain,
          isColdAirAdvection,
        })
      : { ...EMPTY_LAKE_EFFECT_SNOW };

  // 3. Severe Convective & Tornadic Risk Signature (Top Red Banner Priority, Toggle-Gated)
  const severeConvective = evaluateSevereConvectiveSignature({
    allObservations24h,
    rapidWindSpikes,
    openTerrainTrim,
    siteCalibration,
    closestStrikeMi,
    nowMs: refTimeMs,
    enabled: severeConvectiveRiskEnabled,
  });

  // 4. Tropical / Rapid-Deepening Storm Watch
  const recent1hPeak10m = Math.max(
    peak10mGustMph,
    gustyConditions.est10mPeakGustMph,
    latestEst10m?.estPeakGustMph ?? 0
  );
  const tropicalStormWatch = evaluateTropicalRapidDeepeningWatch({
    pressureInHg: latest?.pressureInHg ?? 29.92,
    pressureDelta1HrInHg,
    pressureDelta3HrInHg,
    est10mPeakGustMph: recent1hPeak10m,
  });

  // 5. Mountain Downslope Warming (Chinook / Foehn — strictly gated on >= 750 ft relief within 3 km)
  const downslopeWarming = evaluateDownslopeWarming({
    allObservations24h,
    siteCalibration,
    openTerrainTrim,
    nowMs: refTimeMs,
  });

  return {
    interval,
    windPoints,
    observations: filtered,
    committedPeakGustMph,
    peakGustDirectionDeg,
    peakGustTimestampMs,
    peak10mGustMph,
    peak10mGustDirectionDeg,
    peak10mGustTimestampMs,
    avgWindMph: filtered.length > 0 ? sumAvg / filtered.length : 0,
    liveRainRateInHr,
    rainAccumIn,
    rainAccum1HrIn,
    rainAccum2HrIn,
    rainAccum3HrIn,
    rainAccum6HrIn,
    rainAccum12HrIn,
    calibratedRainAccumBaseIn,
    calibratedRainAccum1HrBaseIn,
    calibratedRainAccum3HrBaseIn,
    calibratedRainAccum6HrBaseIn,
    pressureDelta1HrInHg,
    pressureDelta3HrInHg,
    pressureDelta30mInHg: squallLine.pressureDelta30mInHg,
    wmoPressureTendency,
    tempDeltaF,
    tempDelta30mF: squallLine.tempDelta30mF,
    tempDelta3HrF,
    dewPointDelta1HrF,
    dewPointDelta3HrF,
    dewPointDeltaWindowF: frontalBoundary.dewPointDeltaF,
    windShift30mDeg: squallLine.windShift30mDeg,
    overcastContinuousMinutes,
    isHapticPrecipOnsetActive,
    hasRecentRain10m,
    isActiveHapticRain,
    heavyRainWatchActive,
    isDewPointSpreadNarrowing,
    isValleyColdPool,
    valleyColdPoolStage,
    valleyBasinCoolingOffsetF: isValleyColdPool ? coldPoolEval.basin.basinCoolingOffsetF : 0,
    valleyFeelsLikeOffsetF: isValleyColdPool ? coldPoolEval.basin.feelsLikeOffsetF : 0,
    isColdAirAdvection,
    frontalBoundary,
    approachingSystem,
    stormLifecycle,
    squallLine,
    gustyConditions,
    seaLakeBreeze,
    lakeEffectSnow,
    severeConvective,
    tropicalStormWatch,
    downslopeWarming,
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
