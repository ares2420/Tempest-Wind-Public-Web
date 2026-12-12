import {
  BatteryHealthStatus,
  DEFAULT_SITE_CALIBRATION,
  DistributionBin,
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
} from './types';
import {
  calibrateRainIncrementBase,
  isColdPoolDrainageDirection,
} from './calibration';
import { celsiusToFahrenheit, clamp, fahrenheitToCelsius } from './units';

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
  // Subtle altitude pressure correction (~0.15°C per 100 mb below sea level in dry air)
  const pressureAdjC = ((1013.25 - clamp(stationPressureMb, 700, 1060)) / 100.0) * 0.12 * (1 - rh / 100);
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
  // Saturation vapor pressure (Tetens, Pa)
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
}): ThermalComfortIndex {
  const { airTempF, windSpeedMph, relativeHumidityPct, openTerrainWindMph, solarRadiationWm2 = 0 } = params;
  const effWind = Math.max(0, openTerrainWindMph ?? windSpeedMph);
  const rh = clamp(relativeHumidityPct, 0, 100);

  // NWS Wind Chill Formula (T <= 50°F and Wind >= 3 mph)
  if (airTempF <= 50.0 && effWind >= 3.0) {
    const vPow = Math.pow(effWind, 0.16);
    const wc = 35.74 + 0.6215 * airTempF - 35.75 * vPow + 0.4275 * airTempF * vPow;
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
      effectLabel: `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}°F wind chill`,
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

  // Steadman Apparent Temperature with mild solar warming
  const tempC = fahrenheitToCelsius(airTempF);
  const vaporPressureHpa = (rh / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC));
  const windMps = effWind / 2.23693629;
  const solarBoostC = clamp((solarRadiationWm2 / 1000) * 1.4, 0, 1.8);
  const apparentC = tempC + 0.33 * vaporPressureHpa - 0.70 * windMps - 4.0 + solarBoostC + 3.2;
  const feelsLikeF = celsiusToFahrenheit(apparentC);
  const delta = feelsLikeF - airTempF;
  const advisory =
    feelsLikeF < 40
      ? 'Cold'
      : feelsLikeF < 55
      ? 'Cool'
      : feelsLikeF <= 75
      ? 'Comfortable'
      : 'Warm';

  return {
    mode: ThermalComfortMode.FEELS_LIKE,
    indexTempF: feelsLikeF,
    airTempF,
    windSpeedMph: effWind,
    effectLabel:
      Math.abs(delta) < 0.6
        ? 'Matches air temp'
        : `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}°F vs air`,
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

  // Approximate solar elevation angle (deg)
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
  windDirectionDeg: number;
  pressureDelta3HrInHg: number;
  siteCalibration?: SiteCalibrationConfig;
}): PrecipitationPhaseAnalysis {
  const {
    airTempF,
    wetBulbTempF,
    dewPointF,
    rainRateInHr,
    rainAccum12HrIn,
    rawAvgWindMph,
    isHapticPrecipOnsetActive,
    isValleyColdPool,
    pressureDelta3HrInHg,
    solarRadiationWm2,
  } = params;

  // Estimate Lifted Condensation Level (LCL cloud base in feet)
  const spreadF = Math.max(0, airTempF - dewPointF);
  const cloudBaseFt = Math.round((spreadF / 4.4) * 1000);
  const cloudBaseStatus =
    cloudBaseFt < 1200
      ? `Low Stratus / Fog (~${cloudBaseFt} ft)`
      : cloudBaseFt < 3500
      ? `Low Cloud Deck (~${cloudBaseFt} ft)`
      : cloudBaseFt < 7000
      ? `Mid-Level Deck (~${cloudBaseFt} ft)`
      : `High Cloud Base (~${cloudBaseFt} ft)`;

  // Surface Hazard (Black Ice / Frost)
  let surfaceHazard = SurfaceHazardRisk.NONE;
  const wetGround = rainAccum12HrIn >= 0.02 || rainRateInHr >= 0.01 || isHapticPrecipOnsetActive;
  if (airTempF <= 33.0 && wetGround) {
    surfaceHazard = SurfaceHazardRisk.BLACK_ICE;
  } else if (
    airTempF <= 36.0 &&
    dewPointF <= 34.0 &&
    spreadF <= 4.5 &&
    rawAvgWindMph <= 6.0 &&
    solarRadiationWm2 < 80
  ) {
    surfaceHazard = SurfaceHazardRisk.FROST;
  }

  const isActivePrecip = rainRateInHr >= 0.008 || isHapticPrecipOnsetActive;
  if (!isActivePrecip) {
    const rationale =
      surfaceHazard === SurfaceHazardRisk.BLACK_ICE
        ? `Sub-freezing air (${airTempF.toFixed(1)}°F) over recent moisture (${rainAccum12HrIn.toFixed(2)} in / 12h)`
        : surfaceHazard === SurfaceHazardRisk.FROST
        ? `Radiational cooling (T ${airTempF.toFixed(1)}°F, DP ${dewPointF.toFixed(1)}°F) supports surface frost`
        : pressureDelta3HrInHg <= -0.06
        ? `Falling pressure (${pressureDelta3HrInHg.toFixed(2)} inHg / 3h) — dry ahead of approaching front`
        : `No active haptic precipitation · Dew point spread ${spreadF.toFixed(1)}°F`;

    return {
      activePhase: PrecipitationPhase.DRY,
      label: 'Dry',
      shortLabel: 'DRY',
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard,
      rationale,
    };
  }

  // Active precipitation phase classification via Air Temp, Wet-Bulb Temp, and Valley Cold Pool
  if (airTempF <= 32.0 && wetBulbTempF > 32.5 && isValleyColdPool) {
    return {
      activePhase: PrecipitationPhase.FREEZING_RAIN,
      label: 'Freezing Rain',
      shortLabel: 'FZRA',
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Valley Cold Pool trapping sub-freezing surface air (${airTempF.toFixed(1)}°F) beneath warm nose (Tw ${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  if (airTempF <= 32.2 && wetBulbTempF <= 31.8) {
    return {
      activePhase: PrecipitationPhase.SNOW,
      label: 'Snow',
      shortLabel: 'SNOW',
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Sub-freezing column (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  if (airTempF <= 33.5 && wetBulbTempF <= 32.2) {
    return {
      activePhase: PrecipitationPhase.SLEET,
      label: 'Sleet / Pellets',
      shortLabel: 'SLEET',
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard: SurfaceHazardRisk.BLACK_ICE,
      rationale: `Near-freezing surface (${airTempF.toFixed(1)}°F) with freezing wet-bulb (${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  if (airTempF <= 36.5 && wetBulbTempF <= 34.0) {
    return {
      activePhase: PrecipitationPhase.WINTRY_MIX,
      label: 'Wintry Mix',
      shortLabel: 'MIX',
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard,
      rationale: `Marginal boundary layer (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  if (airTempF <= 41.0) {
    return {
      activePhase: PrecipitationPhase.COLD_RAIN,
      label: 'Cold Rain',
      shortLabel: 'COLD RAIN',
      cloudBaseStatus,
      cloudBaseFt,
      surfaceHazard,
      rationale: `Liquid precip with chilly boundary layer (Air ${airTempF.toFixed(1)}°F · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F)`,
    };
  }

  return {
    activePhase: PrecipitationPhase.RAIN,
    label: 'Rain',
    shortLabel: 'RAIN',
    cloudBaseStatus,
    cloudBaseFt,
    surfaceHazard,
    rationale: `Active haptic precipitation (${rainRateInHr.toFixed(2)} in/hr · Wet-Bulb ${wetBulbTempF.toFixed(1)}°F)`,
  };
}

export function resolveStormConditionLevel(params: {
  gustTriggered: boolean;
  lightningTriggered: boolean;
  pressureFallWatchActive: boolean;
  phaseAnalysis: PrecipitationPhaseAnalysis;
  liveRainRateInHr: number;
  isHapticPrecipOnsetActive: boolean;
}): StormConditionLevel {
  const {
    gustTriggered,
    lightningTriggered,
    pressureFallWatchActive,
    phaseAnalysis,
    liveRainRateInHr,
    isHapticPrecipOnsetActive,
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
    liveRainRateInHr >= 0.01 ||
    isHapticPrecipOnsetActive ||
    phaseAnalysis.surfaceHazard === SurfaceHazardRisk.FROST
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

  // Merge live WebSocket lightning strikes within interval
  const activeStrikes = recentStrikes.filter((s) => s.timestampMs >= cutoffMs);
  for (const s of activeStrikes) {
    if (closestStrikeMi === null || s.distanceMi < closestStrikeMi) {
      closestStrikeMi = s.distanceMi;
    }
  }
  const totalStrikes = Math.max(lightningStrikeCount, activeStrikes.length);

  const rainAccum12HrIn = obs12h.reduce((acc, o) => acc + o.rainIntervalIn, 0);
  const latest = filtered[filtered.length - 1] ?? allObservations24h[allObservations24h.length - 1];
  const earliest = filtered[0];

  // Live rain rate from last 5 minutes of observations
  const fiveMinCutoff = nowMs - 5 * 60_000;
  const recentRainObs = allObservations24h.filter((o) => o.timestampMs >= fiveMinCutoff);
  const liveRainRateInHr =
    recentRainObs.length > 0
      ? recentRainObs.reduce((acc, o) => acc + o.rainRateInHr, 0) / recentRainObs.length
      : latest?.rainRateInHr ?? 0;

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

  // Valley Cold Pool detection
  const vcp = siteCalibration.valleyColdPool;
  const isValleyColdPool =
    vcp.enabled &&
    latest != null &&
    latest.avgMph <= vcp.calmWindThresholdMph &&
    currentSpread <= vcp.dewPointSpreadThresholdF &&
    (latest.solarRadiationWm2 ?? 0) < 60 &&
    isColdPoolDrainageDirection(siteCalibration, latest.directionDeg);

  // Cold Air Advection detection (falling temp + brisk wind + rising pressure)
  const isColdAirAdvection =
    tempDeltaF <= -4.0 && (latest?.avgMph ?? 0) >= 8.0 && pressureDelta3HrInHg >= 0.03;

  const isHapticPrecipOnsetActive =
    lastPrecipOnsetMs !== null && nowMs - lastPrecipOnsetMs <= 10 * 60_000;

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
    isHapticPrecipOnsetActive,
    isDewPointSpreadNarrowing,
    isValleyColdPool,
    isColdAirAdvection,
    hasConfirmedLightning: totalStrikes > 0 && closestStrikeMi !== null,
    lightningStrikeCount: totalStrikes,
    closestStrikeMi,
    recentStrikes: activeStrikes,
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
