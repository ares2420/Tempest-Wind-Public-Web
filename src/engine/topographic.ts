import {
  COMPASS_SECTORS_8,
  CompassSector8,
  DEFAULT_SITE_CALIBRATION,
  LocalObstructionType,
  MacroTerrainType,
  ObstructionProximity,
  SECTOR_CENTER_DEG,
  SectorSiteCalibration,
  SiteCalibrationConfig,
  StationConnectionConfig,
} from './types';
import {
  getMountainRidgeSectors,
  getSectorCalibration,
  getValleyHollowSectors,
  VALLEY_COLD_POOL_BOUNDS,
} from './calibration';
import { clamp } from './units';

const EARTH_RADIUS_KM = 6371.0088;
const INNER_RADIUS_KM = 1.0;
const OUTER_RADIUS_KM = 2.0;
export const COLD_POOL_RELIEF_THRESHOLD_METERS = 25.0;
const METERS_TO_FEET = 3.28084;

export interface LatLon {
  latDeg: number;
  lonDeg: number;
}

export interface TopographicCalibrationOutcome {
  updatedConfig: SiteCalibrationConfig;
  stationElevationMeters: number;
  maxRidgeReliefMeters: number;
  detectedRidgeSectors: CompassSector8[];
  detectedValleySectors: CompassSector8[];
  coldPoolAutoEnabled: boolean;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDegrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

/**
 * Computes destination coordinates on a sphere from (latDeg, lonDeg) along bearingDeg (0=N, 90=E)
 * at distanceKm. Exact port of TopographicCalibrationEngine.destinationPoint.
 */
export function destinationPoint(
  latDeg: number,
  lonDeg: number,
  bearingDeg: number,
  distanceKm: number
): LatLon {
  const angularDist = distanceKm / EARTH_RADIUS_KM;
  const bearingRad = toRadians(bearingDeg);
  const lat1 = toRadians(latDeg);
  const lon1 = toRadians(lonDeg);

  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAd = Math.sin(angularDist);
  const cosAd = Math.cos(angularDist);

  const sinLat2 = clamp(sinLat1 * cosAd + cosLat1 * sinAd * Math.cos(bearingRad), -1.0, 1.0);
  const lat2 = Math.asin(sinLat2);
  const y = Math.sin(bearingRad) * sinAd * cosLat1;
  const x = cosAd - sinLat1 * sinLat2;
  const lon2 = lon1 + Math.atan2(y, x);

  const normLonDeg = ((((toDegrees(lon2) + 540.0) % 360.0) + 360.0) % 360.0) - 180.0;
  const clampedLatDeg = clamp(toDegrees(lat2), -89.999, 89.999);
  return { latDeg: clampedLatDeg, lonDeg: normLonDeg };
}

/**
 * Builds the 17-point coordinate sampling grid:
 * - Index 0: station coordinates
 * - Indices 1..8: N, NE, E, SE, S, SW, W, NW at 1 km
 * - Indices 9..16: N, NE, E, SE, S, SW, W, NW at 2 km
 */
export function buildSamplingGrid(latDeg: number, lonDeg: number): LatLon[] {
  const points: LatLon[] = [{ latDeg, lonDeg }];
  for (const sector of COMPASS_SECTORS_8) {
    points.push(destinationPoint(latDeg, lonDeg, SECTOR_CENTER_DEG[sector], INNER_RADIUS_KM));
  }
  for (const sector of COMPASS_SECTORS_8) {
    points.push(destinationPoint(latDeg, lonDeg, SECTOR_CENTER_DEG[sector], OUTER_RADIUS_KM));
  }
  return points;
}

/**
 * Pure topographic classifier mapping the 17 elevation samples (in meters) plus station sensor AGL
 * into a complete SiteCalibrationConfig. Exact port of computeGpsTopographicCalibration.
 */
export function computeGpsTopographicCalibration(params: {
  stationId: number | null;
  stationElevationFallbackMeters: number | null;
  sensorAglMeters: number | null;
  elevations17Meters: number[];
  existingCalibration?: SiteCalibrationConfig;
  preserveLocalObstructions?: boolean;
  nowMs?: number;
}): TopographicCalibrationOutcome {
  const {
    stationId,
    stationElevationFallbackMeters,
    sensorAglMeters,
    elevations17Meters,
    existingCalibration = DEFAULT_SITE_CALIBRATION,
    preserveLocalObstructions = false,
    nowMs = Date.now(),
  } = params;

  if (elevations17Meters.length !== 17) {
    throw new Error(
      `Expected 17 elevation samples (station + 8x1km + 8x2km), received ${elevations17Meters.length}`
    );
  }

  const demStationElev = Number.isFinite(elevations17Meters[0]) ? elevations17Meters[0] : null;
  const fallbackElev =
    stationElevationFallbackMeters != null && Number.isFinite(stationElevationFallbackMeters)
      ? stationElevationFallbackMeters
      : null;
  const baseStationElevM = demStationElev ?? fallbackElev ?? 0.0;

  const sectorMap: Partial<Record<CompassSector8, SectorSiteCalibration>> = {};
  let maxRidgeReliefM = 0.0;

  COMPASS_SECTORS_8.forEach((sector, idx) => {
    const elev1Km = Number.isFinite(elevations17Meters[1 + idx])
      ? elevations17Meters[1 + idx]
      : baseStationElevM;
    const elev2Km = Number.isFinite(elevations17Meters[9 + idx])
      ? elevations17Meters[9 + idx]
      : baseStationElevM;
    const delta1Km = elev1Km - baseStationElevM;
    const delta2Km = elev2Km - baseStationElevM;
    const maxDelta = Math.max(delta1Km, delta2Km);
    const minDelta = Math.min(delta1Km, delta2Km);
    const avgDelta = (delta1Km + delta2Km) / 2.0;

    if (maxDelta > maxRidgeReliefM) {
      maxRidgeReliefM = maxDelta;
    }

    let macroTerrain: MacroTerrainType;
    if (maxDelta >= COLD_POOL_RELIEF_THRESHOLD_METERS || avgDelta >= 20.0) {
      macroTerrain = MacroTerrainType.MOUNTAIN_RIDGE;
    } else if (minDelta <= -20.0 || avgDelta <= -15.0) {
      macroTerrain = MacroTerrainType.VALLEY_HOLLOW;
    } else if (Math.max(Math.abs(delta1Km), Math.abs(delta2Km)) >= 8.0) {
      macroTerrain = MacroTerrainType.ROLLING_HILLS;
    } else {
      macroTerrain = MacroTerrainType.OPEN_PLAIN;
    }

    const previousSector = getSectorCalibration(existingCalibration, sector);
    const localObstruction = preserveLocalObstructions
      ? previousSector.localObstruction
      : LocalObstructionType.NONE_OPEN;
    const proximity = preserveLocalObstructions
      ? previousSector.proximity
      : ObstructionProximity.CLOSE_TALL;

    sectorMap[sector] = {
      macroTerrain,
      localObstruction,
      proximity,
      manualMultiplierOverride: null,
      gpsElevationDelta1KmM: Math.round(delta1Km * 10) / 10,
      gpsElevationDelta2KmM: Math.round(delta2Km * 10) / 10,
    };
  });

  const coldPoolAutoEnabled = maxRidgeReliefM > COLD_POOL_RELIEF_THRESHOLD_METERS;
  const measuredReliefFt = clamp(
    Math.round((maxRidgeReliefM * METERS_TO_FEET) / 25.0) * 25,
    VALLEY_COLD_POOL_BOUNDS.MIN_ELEVATION_OFFSET_FT,
    VALLEY_COLD_POOL_BOUNDS.MAX_ELEVATION_OFFSET_FT
  );

  const updatedValleyConfig = coldPoolAutoEnabled
    ? {
        ...existingCalibration.valleyColdPool,
        enabled: true,
        elevationOffsetFt: measuredReliefFt,
      }
    : {
        ...existingCalibration.valleyColdPool,
        enabled: false,
      };

  const resolvedAgl =
    sensorAglMeters != null && Number.isFinite(sensorAglMeters) && sensorAglMeters > 0
      ? sensorAglMeters
      : existingCalibration.sensorAglMeters;

  const updatedConfig: SiteCalibrationConfig = {
    ...existingCalibration,
    sectorCalibrations: sectorMap,
    sensorAglMeters: resolvedAgl,
    stationElevationMeters: Math.round(baseStationElevM * 10) / 10,
    detectedMaxRidgeReliefMeters: Math.round(maxRidgeReliefM * 10) / 10,
    gpsAutoCalibrated: true,
    gpsAutoCalibratedStationId: stationId,
    gpsAutoCalibratedAtMs: nowMs,
    hasManualEdits: false,
    valleyColdPool: updatedValleyConfig,
  };

  return {
    updatedConfig,
    stationElevationMeters: baseStationElevM,
    maxRidgeReliefMeters: maxRidgeReliefM,
    detectedRidgeSectors: getMountainRidgeSectors(updatedConfig),
    detectedValleySectors: getValleyHollowSectors(updatedConfig),
    coldPoolAutoEnabled,
  };
}

/**
 * Queries the Open-Meteo Elevation API via our Express proxy (/api/elevation) for the
 * station coordinates plus 8 surrounding compass points at 1 km and 2 km radii.
 */
export async function fetchAndComputeGpsCalibration(params: {
  stationConnection: StationConnectionConfig;
  existingCalibration?: SiteCalibrationConfig;
  preserveLocalObstructions?: boolean;
}): Promise<TopographicCalibrationOutcome> {
  const { stationConnection, existingCalibration, preserveLocalObstructions = false } = params;
  const lat = stationConnection.latitudeDeg;
  const lon = stationConnection.longitudeDeg;

  if (
    lat == null ||
    lon == null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    throw new Error('Station GPS coordinates are required. Connect a station or enter latitude/longitude first.');
  }

  const grid = buildSamplingGrid(lat, lon);
  const latsParam = grid.map((p) => p.latDeg.toFixed(5)).join(',');
  const lonsParam = grid.map((p) => p.lonDeg.toFixed(5)).join(',');

  const res = await fetch(
    `https://api.open-meteo.com/v1/elevation?latitude=${encodeURIComponent(latsParam)}&longitude=${encodeURIComponent(lonsParam)}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    }
  );
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    const errMsg =
      (typeof payload?.reason === 'string' && payload.reason) ||
      (typeof payload?.error === 'string' && payload.error) ||
      `Open-Meteo Elevation API returned HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  const elevArr: unknown = payload?.elevation;
  if (!Array.isArray(elevArr) || elevArr.length < 17) {
    throw new Error(`Incomplete elevation response (${Array.isArray(elevArr) ? elevArr.length : 0}/17 points)`);
  }

  const elevations = elevArr.slice(0, 17).map((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : stationConnection.elevationMeters ?? 0;
  });

  return computeGpsTopographicCalibration({
    stationId: stationConnection.stationId,
    stationElevationFallbackMeters: stationConnection.elevationMeters,
    sensorAglMeters: stationConnection.sensorAglMeters,
    elevations17Meters: elevations,
    existingCalibration,
    preserveLocalObstructions,
  });
}
