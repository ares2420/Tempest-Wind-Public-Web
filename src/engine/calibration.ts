import {
  COMPASS_SECTORS_8,
  CompassSector8,
  DEFAULT_SITE_CALIBRATION,
  ExposureSector,
  HistoryPoint,
  LocalObstructionType,
  MacroTerrainType,
  ObstructionProximity,
  SECTOR_CENTER_DEG,
  SectorSiteCalibration,
  SiteCalibrationConfig,
} from './types';
import { clamp, degreesToCardinal } from './units';

export const MIN_SECTOR_MULTIPLIER = 0.80;
export const MAX_SECTOR_MULTIPLIER = 2.00;
export const DEFAULT_RAIN_GAUGE_MULTIPLIER = 1.00;
export const MIN_RAIN_GAUGE_MULTIPLIER = 0.80;
export const MAX_RAIN_GAUGE_MULTIPLIER = 1.30;
export const DEFAULT_TRUE_NORTH_OFFSET_DEG = 0;
export const MIN_TRUE_NORTH_OFFSET_DEG = -180;
export const MAX_TRUE_NORTH_OFFSET_DEG = 180;

export const RAIN_HEAVY_THRESHOLD_IN_HR = 0.15;
export const RAIN_LIGHT_MOD_BASE_MULTIPLIER = 1.00;
export const RAIN_HEAVY_BASE_MULTIPLIER = 1.00;
export const RAIN_MIXED_FALLBACK_MULTIPLIER = 1.00;

export const VALLEY_COLD_POOL_BOUNDS = {
  DEFAULT_ELEVATION_OFFSET_FT: 300,
  MIN_ELEVATION_OFFSET_FT: 50,
  MAX_ELEVATION_OFFSET_FT: 1500,
  DEFAULT_CALM_WIND_THRESHOLD_MPH: 4.5,
  MIN_CALM_WIND_THRESHOLD_MPH: 1.0,
  MAX_CALM_WIND_THRESHOLD_MPH: 10.0,
  DEFAULT_DEW_POINT_SPREAD_F: 3.0,
  MIN_DEW_POINT_SPREAD_F: 1.0,
  MAX_DEW_POINT_SPREAD_F: 8.0,
};

export interface MacroTerrainMeta {
  label: string;
  shortLabel: string;
  roughnessLengthM: number;
  fallbackReliefSlope: number;
}

export const MACRO_TERRAIN_META: Record<MacroTerrainType, MacroTerrainMeta> = {
  [MacroTerrainType.OPEN_WATER]: {
    label: 'Open Water',
    shortLabel: 'Open Water',
    roughnessLengthM: 0.0002,
    fallbackReliefSlope: 0.000,
  },
  [MacroTerrainType.OPEN_PLAIN]: {
    label: 'Open Plain',
    shortLabel: 'Open Plain',
    roughnessLengthM: 0.03,
    fallbackReliefSlope: 0.000,
  },
  [MacroTerrainType.ROLLING_HILLS]: {
    label: 'Rolling Hills',
    shortLabel: 'Hills',
    roughnessLengthM: 0.08,
    fallbackReliefSlope: 0.015,
  },
  [MacroTerrainType.MOUNTAIN_RIDGE]: {
    label: 'Mountain / Ridge',
    shortLabel: 'Ridge',
    roughnessLengthM: 0.14,
    fallbackReliefSlope: 0.055,
  },
  [MacroTerrainType.VALLEY_HOLLOW]: {
    label: 'Exposed Ridge / Hilltop',
    shortLabel: 'Hilltop / Ridge',
    roughnessLengthM: 0.03,
    fallbackReliefSlope: 0.025,
  },
};

export interface ObstructionProximityMeta {
  label: string;
  shortLabel: string;
  fetchExposureWeight: number;
}

export const OBSTRUCTION_PROXIMITY_META: Record<ObstructionProximity, ObstructionProximityMeta> = {
  [ObstructionProximity.CLOSE_TALL]: {
    label: 'Close / Tall',
    shortLabel: 'Close/Tall',
    fetchExposureWeight: 1.00,
  },
  [ObstructionProximity.FAR_LOW]: {
    label: 'Far / Low',
    shortLabel: 'Far/Low',
    fetchExposureWeight: 0.38,
  },
};

export interface LocalObstructionMeta {
  label: string;
  shortLabel: string;
  roughnessIncrementM: number;
  opticalSolidity: number;
}

export const LOCAL_OBSTRUCTION_META: Record<LocalObstructionType, LocalObstructionMeta> = {
  [LocalObstructionType.NONE_OPEN]: {
    label: 'None / Open',
    shortLabel: 'Open',
    roughnessIncrementM: 0.00,
    opticalSolidity: 0.00,
  },
  [LocalObstructionType.NEIGHBOR_HOUSE]: {
    label: "Neighbor's House / Roofline",
    shortLabel: 'House',
    roughnessIncrementM: 0.25,
    opticalSolidity: 0.55,
  },
  [LocalObstructionType.SCATTERED_TREES]: {
    label: 'Scattered Trees',
    shortLabel: 'Trees',
    roughnessIncrementM: 0.18,
    opticalSolidity: 0.35,
  },
  [LocalObstructionType.DENSE_TREE_LINE]: {
    label: 'Dense Tree Line',
    shortLabel: 'Dense Trees',
    roughnessIncrementM: 0.45,
    opticalSolidity: 0.72,
  },
};

export const EXPOSURE_SECTOR_META: Record<
  ExposureSector,
  { shortDescription: string; compactDescription: string; stormBadgeDescription: string }
> = {
  [ExposureSector.OPEN_FIELD]: {
    shortDescription: 'Open Field',
    compactDescription: 'Open Field',
    stormBadgeDescription: 'Open Field',
  },
  [ExposureSector.SUBURBAN]: {
    shortDescription: 'Suburban',
    compactDescription: 'Suburban',
    stormBadgeDescription: 'Suburban',
  },
  [ExposureSector.WOODED_LOT]: {
    shortDescription: 'Wooded Lot',
    compactDescription: 'Wooded',
    stormBadgeDescription: 'Wooded',
  },
  [ExposureSector.CUSTOM_SECTOR]: {
    shortDescription: 'Custom Sector',
    compactDescription: 'Custom',
    stormBadgeDescription: 'Custom',
  },
};

export function sectorFromDegrees(directionDeg: number): CompassSector8 {
  const norm = ((directionDeg % 360) + 360) % 360;
  const idx = Math.floor(norm / 45.0 + 0.5) % 8;
  return COMPASS_SECTORS_8[idx];
}

export function defaultSectorCalibration(): SectorSiteCalibration {
  return {
    macroTerrain: MacroTerrainType.OPEN_PLAIN,
    localObstruction: LocalObstructionType.NONE_OPEN,
    proximity: ObstructionProximity.CLOSE_TALL,
    manualMultiplierOverride: null,
    gpsElevationDelta1KmM: null,
    gpsElevationDelta2KmM: null,
    gpsElevationDelta3KmM: null,
    osmObstructionSummary: null,
  };
}

/**
 * Dynamic WMO / Wieringa neutral atmospheric boundary-layer wind exposure & turbulence engine.
 * Exact port of DynamicWindExposurePhysics from WeatherFlowModels.kt.
 */
export const DynamicWindExposurePhysics = {
  STANDARD_REF_HEIGHT_M: 10.0,
  OPEN_WATER_Z0_M: 0.0002,
  OPEN_TERRAIN_Z0_M: 0.03,
  BLENDING_HEIGHT_M: 60.0,
  MIN_SENSOR_AGL_M: 1.5,
  MAX_SENSOR_AGL_M: 30.0,
  MIN_GUST_TURBULENCE_FACTOR: 0.55,
  MAX_GUST_TURBULENCE_FACTOR: 0.88,

  openLogRatio: Math.log(10.0 / 0.03) / Math.log(60.0 / 0.03),
  openTurbulenceIntensity: 1.0 / Math.log(10.0 / 0.03),

  effectiveRoughnessLengthM(sector: SectorSiteCalibration): number {
    const localDeltaZ0 =
      LOCAL_OBSTRUCTION_META[sector.localObstruction].roughnessIncrementM *
      OBSTRUCTION_PROXIMITY_META[sector.proximity].fetchExposureWeight;
    const minZ0 =
      sector.macroTerrain === MacroTerrainType.OPEN_WATER
        ? this.OPEN_WATER_Z0_M
        : this.OPEN_TERRAIN_Z0_M;
    return clamp(
      MACRO_TERRAIN_META[sector.macroTerrain].roughnessLengthM + localDeltaZ0,
      minZ0,
      0.85
    );
  },

  effectiveMeasurementHeightM(sensorAglMeters: number | null | undefined, roughnessLengthM: number): number {
    const rawAgl =
      sensorAglMeters != null && Number.isFinite(sensorAglMeters) && sensorAglMeters > 0
        ? clamp(sensorAglMeters, this.MIN_SENSOR_AGL_M, this.MAX_SENSOR_AGL_M)
        : this.STANDARD_REF_HEIGHT_M;
    return Math.max(rawAgl, 2.6 * roughnessLengthM);
  },

  computeProfileTransferFactor(sensorAglMeters: number | null | undefined, roughnessLengthM: number): number {
    const z0 = clamp(roughnessLengthM, this.OPEN_WATER_Z0_M, 0.85);
    const zEff = this.effectiveMeasurementHeightM(sensorAglMeters, z0);
    return clamp(
      this.openLogRatio * (Math.log(this.BLENDING_HEIGHT_M / z0) / Math.log(zEff / z0)),
      0.82,
      1.85
    );
  },

  computeWakeShelterFactor(obstruction: LocalObstructionType, proximity: ObstructionProximity): number {
    const shelterAttenuation = clamp(
      0.18 *
        LOCAL_OBSTRUCTION_META[obstruction].opticalSolidity *
        OBSTRUCTION_PROXIMITY_META[proximity].fetchExposureWeight,
      0.0,
      0.30
    );
    return 1.0 / (1.0 - shelterAttenuation);
  },

  effectiveUpwindSlope(sector: SectorSiteCalibration): number {
    const d1 =
      sector.gpsElevationDelta1KmM != null && Number.isFinite(sector.gpsElevationDelta1KmM)
        ? sector.gpsElevationDelta1KmM
        : null;
    const d3 =
      sector.gpsElevationDelta3KmM != null && Number.isFinite(sector.gpsElevationDelta3KmM)
        ? sector.gpsElevationDelta3KmM
        : null;
    const d2 =
      sector.gpsElevationDelta2KmM != null && Number.isFinite(sector.gpsElevationDelta2KmM)
        ? sector.gpsElevationDelta2KmM
        : null;
    if (d1 !== null || d3 !== null || d2 !== null) {
      const s1 = Math.max(0, (d1 ?? 0) / 1000.0);
      const sOuter =
        d3 !== null ? Math.max(0, d3 / 3000.0) : Math.max(0, (d2 ?? 0) / 2000.0);
      return clamp(Math.max(s1, sOuter), 0.0, 0.30);
    }
    if (
      sector.macroTerrain === MacroTerrainType.ROLLING_HILLS ||
      sector.macroTerrain === MacroTerrainType.MOUNTAIN_RIDGE
    ) {
      return MACRO_TERRAIN_META[sector.macroTerrain].fallbackReliefSlope;
    }
    return 0.0;
  },

  effectiveValleyDropSlope(sector: SectorSiteCalibration): number {
    const d1 =
      sector.gpsElevationDelta1KmM != null && Number.isFinite(sector.gpsElevationDelta1KmM)
        ? sector.gpsElevationDelta1KmM
        : null;
    const d3 =
      sector.gpsElevationDelta3KmM != null && Number.isFinite(sector.gpsElevationDelta3KmM)
        ? sector.gpsElevationDelta3KmM
        : null;
    const d2 =
      sector.gpsElevationDelta2KmM != null && Number.isFinite(sector.gpsElevationDelta2KmM)
        ? sector.gpsElevationDelta2KmM
        : null;
    if (d1 !== null || d3 !== null || d2 !== null) {
      const v1 = Math.max(0, -(d1 ?? 0) / 1000.0);
      const vOuter =
        d3 !== null ? Math.max(0, -d3 / 3000.0) : Math.max(0, -(d2 ?? 0) / 2000.0);
      return clamp(Math.max(v1, vOuter), 0.0, 0.25);
    }
    return sector.macroTerrain === MacroTerrainType.VALLEY_HOLLOW
      ? MACRO_TERRAIN_META[sector.macroTerrain].fallbackReliefSlope
      : 0.0;
  },

  computeTopographicReliefFactor(sector: SectorSiteCalibration): number {
    const meta = MACRO_TERRAIN_META[sector.macroTerrain];
    switch (sector.macroTerrain) {
      case MacroTerrainType.OPEN_WATER:
      case MacroTerrainType.OPEN_PLAIN:
        return 1.00;
      case MacroTerrainType.ROLLING_HILLS: {
        const slope = Math.max(this.effectiveUpwindSlope(sector), meta.fallbackReliefSlope * 0.5);
        return 1.0 + clamp(1.8 * slope, 0.02, 0.14);
      }
      case MacroTerrainType.MOUNTAIN_RIDGE: {
        const slope = Math.max(this.effectiveUpwindSlope(sector), meta.fallbackReliefSlope * 0.5);
        return 1.0 + clamp(2.0 * slope, 0.06, 0.32);
      }
      case MacroTerrainType.VALLEY_HOLLOW: {
        // Exposed ridge / hilltop crest overlooking lower terrain: mild speed-up reduction toward open flat 10m
        const drop = Math.max(this.effectiveValleyDropSlope(sector), meta.fallbackReliefSlope * 0.5);
        return 1.0 - clamp(0.45 * drop, 0.01, 0.10);
      }
    }
  },

  computeSectorAutoMultiplier(sector: SectorSiteCalibration, sensorAglMeters?: number | null): number {
    const z0 = this.effectiveRoughnessLengthM(sector);
    const profileFactor = this.computeProfileTransferFactor(sensorAglMeters, z0);
    const wakeFactor = this.computeWakeShelterFactor(sector.localObstruction, sector.proximity);
    const topoFactor = this.computeTopographicReliefFactor(sector);
    return clamp(profileFactor * wakeFactor * topoFactor, MIN_SECTOR_MULTIPLIER, MAX_SECTOR_MULTIPLIER);
  },

  computeSectorGustTurbulenceFactor(sector: SectorSiteCalibration, sensorAglMeters?: number | null): number {
    const z0 = this.effectiveRoughnessLengthM(sector);
    const zEff = this.effectiveMeasurementHeightM(sensorAglMeters, z0);
    const siteTurbulenceIntensity = 1.0 / Math.log(zEff / z0);
    const excessTurbulence = Math.max(0, siteTurbulenceIntensity - this.openTurbulenceIntensity);
    const upwindSlope =
      sector.macroTerrain === MacroTerrainType.OPEN_PLAIN ||
      sector.macroTerrain === MacroTerrainType.OPEN_WATER
        ? 0.0
        : this.effectiveUpwindSlope(sector);
    return clamp(
      0.58 + 0.85 * excessTurbulence + 0.65 * upwindSlope,
      this.MIN_GUST_TURBULENCE_FACTOR,
      this.MAX_GUST_TURBULENCE_FACTOR
    );
  },
};

export function computeAglHeightMultiplier(sensorAglMeters: number | null | undefined): number {
  if (sensorAglMeters == null || !Number.isFinite(sensorAglMeters) || sensorAglMeters <= 0) return 1.00;
  return clamp(
    DynamicWindExposurePhysics.computeProfileTransferFactor(
      sensorAglMeters,
      DynamicWindExposurePhysics.OPEN_TERRAIN_Z0_M
    ),
    0.90,
    1.40
  );
}

export function getSectorCalibration(
  config: SiteCalibrationConfig,
  sector: CompassSector8
): SectorSiteCalibration {
  return config.sectorCalibrations[sector] ?? defaultSectorCalibration();
}

export function sectorHasNonNeutralConfig(sector: SectorSiteCalibration): boolean {
  return (
    sector.macroTerrain !== MacroTerrainType.OPEN_PLAIN ||
    sector.localObstruction !== LocalObstructionType.NONE_OPEN ||
    sector.manualMultiplierOverride !== null
  );
}

export function getSectorCompactDescriptor(sector: SectorSiteCalibration): string {
  if (sector.manualMultiplierOverride !== null) return 'Manual';
  if (sector.localObstruction !== LocalObstructionType.NONE_OPEN && sector.macroTerrain !== MacroTerrainType.OPEN_PLAIN) {
    return `${MACRO_TERRAIN_META[sector.macroTerrain].shortLabel} · ${LOCAL_OBSTRUCTION_META[sector.localObstruction].shortLabel}`;
  }
  if (sector.localObstruction !== LocalObstructionType.NONE_OPEN) {
    return LOCAL_OBSTRUCTION_META[sector.localObstruction].shortLabel;
  }
  return MACRO_TERRAIN_META[sector.macroTerrain].shortLabel;
}

export function getSectorEffectiveMultiplier(
  sector: SectorSiteCalibration,
  sensorAglMeters?: number | null
): number {
  const auto = DynamicWindExposurePhysics.computeSectorAutoMultiplier(sector, sensorAglMeters);
  return clamp(sector.manualMultiplierOverride ?? auto, MIN_SECTOR_MULTIPLIER, MAX_SECTOR_MULTIPLIER);
}

export function applyTrueNorthOffset(config: SiteCalibrationConfig, rawDirectionDeg: number): number {
  const clamped = clamp(config.trueNorthOffsetDeg, MIN_TRUE_NORTH_OFFSET_DEG, MAX_TRUE_NORTH_OFFSET_DEG);
  return (((rawDirectionDeg + clamped) % 360) + 360) % 360;
}

export function hasDirectionalSiteModel(config: SiteCalibrationConfig): boolean {
  if (config.gpsAutoCalibrated) return true;
  if (config.sensorAglMeters != null && Number.isFinite(config.sensorAglMeters) && config.sensorAglMeters > 0) {
    return true;
  }
  return COMPASS_SECTORS_8.some((sec) => sectorHasNonNeutralConfig(getSectorCalibration(config, sec)));
}

export function multiplierForDirection(
  config: SiteCalibrationConfig,
  directionDeg: number,
  directionAlreadyCorrected = false
): number {
  const trueDir = directionAlreadyCorrected
    ? ((directionDeg % 360) + 360) % 360
    : applyTrueNorthOffset(config, directionDeg);
  const sector = getSectorCalibration(config, sectorFromDegrees(trueDir));
  return getSectorEffectiveMultiplier(sector, config.sensorAglMeters);
}

export function gustTurbulenceFactorForDirection(
  config: SiteCalibrationConfig,
  directionDeg: number,
  directionAlreadyCorrected = false
): number {
  const trueDir = directionAlreadyCorrected
    ? ((directionDeg % 360) + 360) % 360
    : applyTrueNorthOffset(config, directionDeg);
  const sector = getSectorCalibration(config, sectorFromDegrees(trueDir));
  return DynamicWindExposurePhysics.computeSectorGustTurbulenceFactor(sector, config.sensorAglMeters);
}

export function getMountainRidgeSectors(config: SiteCalibrationConfig): CompassSector8[] {
  return COMPASS_SECTORS_8.filter(
    (s) => getSectorCalibration(config, s).macroTerrain === MacroTerrainType.MOUNTAIN_RIDGE
  );
}

export function getValleyHollowSectors(config: SiteCalibrationConfig): CompassSector8[] {
  return COMPASS_SECTORS_8.filter(
    (s) => getSectorCalibration(config, s).macroTerrain === MacroTerrainType.VALLEY_HOLLOW
  );
}

/**
 * Returns compass sectors with Open-Water fetch from either manual 8-direction site compass
 * selection (MacroTerrainType.OPEN_WATER) or OpenStreetMap water-body detection within
 * maxDistanceKm (2 km for Sea/Lake Breeze Front, 5 km for Lake-Effect Snow Band Risk).
 */
export function getOpenWaterSectors(
  config: SiteCalibrationConfig,
  maxDistanceKm: 2 | 5 = 5
): CompassSector8[] {
  const found = new Set<CompassSector8>();
  for (const s of COMPASS_SECTORS_8) {
    if (getSectorCalibration(config, s).macroTerrain === MacroTerrainType.OPEN_WATER) {
      found.add(s);
    }
  }
  for (const s of config.detectedWaterSectors2Km ?? []) {
    found.add(s);
  }
  if (maxDistanceKm >= 5) {
    for (const s of config.detectedWaterSectors5Km ?? []) {
      found.add(s);
    }
  }
  return COMPASS_SECTORS_8.filter((s) => found.has(s));
}

export function isColdPoolDrainageDirection(
  config: SiteCalibrationConfig,
  trueDirectionDeg: number
): boolean {
  const ridges = getMountainRidgeSectors(config);
  const valleys = getValleyHollowSectors(config);
  const norm = ((trueDirectionDeg % 360) + 360) % 360;
  if (ridges.length > 0) {
    return ridges.some((sector) => {
      const diff = Math.abs((((norm - SECTOR_CENTER_DEG[sector]) % 360) + 540) % 360 - 180);
      return diff <= 35;
    });
  }
  if (valleys.length > 0) {
    return valleys.some((sector) => {
      const center = SECTOR_CENTER_DEG[sector];
      const diffDirect = Math.abs((((norm - center) % 360) + 540) % 360 - 180);
      const diffOpposite = Math.abs((((norm - ((center + 180) % 360)) % 360) + 540) % 360 - 180);
      return diffDirect <= 35 || diffOpposite <= 35;
    });
  }
  return true;
}

export interface OpenTerrainWindEstimate {
  sector: ExposureSector;
  cardinal: string;
  baseMultiplier: number;
  userTrim: number;
  effectiveMultiplier: number;
  estSustainedMph: number;
  estPeakGustMph: number;
  sustainedDeltaMph: number;
  gustDeltaMph: number;
  correctedDirectionDeg: number;
  directionalDescriptor: string | null;
  sectorLabel: string;
  compactSectorLabel: string;
  stormBadgeLabel: string;
}

export interface HistoryOpenTerrainSummary {
  estAvgWindMph: number;
  estPeakGustMph: number;
  avgDeltaVsRawMph: number;
  peakGustDeltaVsRawMph: number;
}

export function resolveExposureSector(
  directionDeg: number,
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION,
  directionAlreadyCorrected = false
): ExposureSector {
  const trueDir = directionAlreadyCorrected
    ? ((directionDeg % 360) + 360) % 360
    : applyTrueNorthOffset(siteCalibration, directionDeg);
  const secCal = getSectorCalibration(siteCalibration, sectorFromDegrees(trueDir));
  if (secCal.manualMultiplierOverride !== null) return ExposureSector.CUSTOM_SECTOR;
  if (secCal.localObstruction === LocalObstructionType.DENSE_TREE_LINE) return ExposureSector.WOODED_LOT;
  if (secCal.localObstruction !== LocalObstructionType.NONE_OPEN) return ExposureSector.SUBURBAN;
  if (secCal.macroTerrain === MacroTerrainType.MOUNTAIN_RIDGE) return ExposureSector.WOODED_LOT;
  if (secCal.macroTerrain === MacroTerrainType.OPEN_WATER) return ExposureSector.OPEN_FIELD;
  if (secCal.macroTerrain !== MacroTerrainType.OPEN_PLAIN) return ExposureSector.SUBURBAN;
  return ExposureSector.OPEN_FIELD;
}

export const GUST_TURBULENCE_DAMPING = 0.60;

export function estimateOpenTerrainGustMph(
  rawGustMph: number,
  directionDeg: number,
  userCalibrationTrim = 1.0,
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION,
  directionAlreadyCorrected = false
): number {
  const safeGust = Math.max(0, rawGustMph);
  const baseM = multiplierForDirection(siteCalibration, directionDeg, directionAlreadyCorrected);
  const trim = clamp(userCalibrationTrim, 0.80, 1.30);
  const effectiveM = baseM * trim;
  const gustFactor = Math.max(0.5, 1.0 + (effectiveM - 1.0) * GUST_TURBULENCE_DAMPING);
  return safeGust * gustFactor;
}

export function compass10mSustainedMultiplier(
  directionDeg: number,
  userCalibrationTrim = 1.0,
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION,
  directionAlreadyCorrected = false
): number {
  const baseM = multiplierForDirection(siteCalibration, directionDeg, directionAlreadyCorrected);
  const trim = clamp(userCalibrationTrim, 0.80, 1.30);
  return Math.max(0.5, baseM * trim);
}

export function compass10mGustMultiplier(
  directionDeg: number,
  userCalibrationTrim = 1.0,
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION,
  directionAlreadyCorrected = false
): number {
  const baseM = multiplierForDirection(siteCalibration, directionDeg, directionAlreadyCorrected);
  const trim = clamp(userCalibrationTrim, 0.80, 1.30);
  const effectiveM = baseM * trim;
  return Math.max(0.5, 1.0 + (effectiveM - 1.0) * GUST_TURBULENCE_DAMPING);
}

export function estimateOpenTerrainWind(
  rawWindMph: number,
  rawGustMph: number,
  directionDeg: number,
  userCalibrationTrim = 1.0,
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION,
  directionAlreadyCorrected = false
): OpenTerrainWindEstimate {
  const safeRawWind = Math.max(0, rawWindMph);
  const safeRawGust = Math.max(0, rawGustMph);
  const trueDir = directionAlreadyCorrected
    ? ((directionDeg % 360) + 360) % 360
    : applyTrueNorthOffset(siteCalibration, directionDeg);
  const sector = resolveExposureSector(trueDir, siteCalibration, true);
  const baseM = multiplierForDirection(siteCalibration, trueDir, true);
  const trim = clamp(userCalibrationTrim, 0.80, 1.30);
  const effectiveM = baseM * trim;
  const estSustained = safeRawWind * effectiveM;
  const dampedGust = estimateOpenTerrainGustMph(safeRawGust, trueDir, trim, siteCalibration, true);
  const estGust = Math.max(dampedGust, estSustained);
  const descriptor = hasDirectionalSiteModel(siteCalibration)
    ? getSectorCompactDescriptor(getSectorCalibration(siteCalibration, sectorFromDegrees(trueDir)))
    : null;
  const cardinal = degreesToCardinal(trueDir);
  const meta = EXPOSURE_SECTOR_META[sector];

  return {
    sector,
    cardinal,
    baseMultiplier: baseM,
    userTrim: trim,
    effectiveMultiplier: effectiveM,
    estSustainedMph: estSustained,
    estPeakGustMph: estGust,
    sustainedDeltaMph: estSustained - safeRawWind,
    gustDeltaMph: estGust - safeRawGust,
    correctedDirectionDeg: trueDir,
    directionalDescriptor: descriptor,
    sectorLabel: `${cardinal} ${descriptor ?? meta.shortDescription}`,
    compactSectorLabel: `${cardinal} ${descriptor ?? meta.compactDescription}`,
    stormBadgeLabel: `${cardinal} ${descriptor ?? meta.stormBadgeDescription}`,
  };
}

export function computeHistoryOpenTerrainSummary(
  points: HistoryPoint[],
  userCalibrationTrim = 1.0,
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION,
  directionsAlreadyCorrected = true
): HistoryOpenTerrainSummary {
  if (points.length === 0) {
    return { estAvgWindMph: 0, estPeakGustMph: 0, avgDeltaVsRawMph: 0, peakGustDeltaVsRawMph: 0 };
  }
  let sumRawAvg = 0;
  let sumEstAvg = 0;
  let maxRawGust = 0;
  let maxEstGust = 0;

  for (const pt of points) {
    const est = estimateOpenTerrainWind(
      pt.avgMph,
      pt.gustMph,
      pt.directionDeg,
      userCalibrationTrim,
      siteCalibration,
      directionsAlreadyCorrected
    );
    sumRawAvg += pt.avgMph;
    sumEstAvg += est.estSustainedMph;
    if (pt.gustMph > maxRawGust) maxRawGust = pt.gustMph;
    if (est.estPeakGustMph > maxEstGust) maxEstGust = est.estPeakGustMph;
  }

  const rawAvg = sumRawAvg / points.length;
  const estAvg = sumEstAvg / points.length;
  return {
    estAvgWindMph: estAvg,
    estPeakGustMph: maxEstGust,
    avgDeltaVsRawMph: estAvg - rawAvg,
    peakGustDeltaVsRawMph: maxEstGust - maxRawGust,
  };
}

export function adjustHistoryPointsForOpenTerrain(
  points: HistoryPoint[],
  userCalibrationTrim = 1.0,
  siteCalibration: SiteCalibrationConfig = DEFAULT_SITE_CALIBRATION,
  directionsAlreadyCorrected = true
): HistoryPoint[] {
  return points.map((pt) => {
    const est = estimateOpenTerrainWind(
      pt.avgMph,
      pt.gustMph,
      pt.directionDeg,
      userCalibrationTrim,
      siteCalibration,
      directionsAlreadyCorrected
    );
    return {
      ...pt,
      timestampMs: pt.timestampMs,
      avgMph: est.estSustainedMph,
      lullMph: Math.min(pt.lullMph * est.effectiveMultiplier, est.estSustainedMph),
      gustMph: est.estPeakGustMph,
      directionDeg: est.correctedDirectionDeg,
      rawRainIn: pt.rawRainIn,
      calibratedRainBaseIn: pt.calibratedRainBaseIn,
      pressureInHg: pt.pressureInHg,
      dewPointF: pt.dewPointF,
    };
  });
}

/**
 * Rain calibration helpers applied strictly to true raw Tempest haptic sensor
 * increments (obs_st[12] in mm ÷ 25.4) — never WeatherFlow NearCast nc_rain (obs_st[19] / [20]).
 */
export function rainCalibrationBaseMultiplier(rawRateInHr: number): number {
  return rawRateInHr >= RAIN_HEAVY_THRESHOLD_IN_HR
    ? RAIN_HEAVY_BASE_MULTIPLIER
    : RAIN_LIGHT_MOD_BASE_MULTIPLIER;
}

export function calibrateRainIncrementBase(rainIncrementIn: number, rawRateInHr: number): number {
  if (rainIncrementIn <= 0) return 0;
  return rainIncrementIn * rainCalibrationBaseMultiplier(rawRateInHr);
}

export function calibrateRainRate(rawRateInHr: number, userRainTrim = 1.0): number {
  if (rawRateInHr <= 0) return 0;
  const trim = clamp(userRainTrim, MIN_RAIN_GAUGE_MULTIPLIER, MAX_RAIN_GAUGE_MULTIPLIER);
  return rawRateInHr * rainCalibrationBaseMultiplier(rawRateInHr) * trim;
}
