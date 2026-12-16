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
  sectorFromDegrees,
  sectorHasNonNeutralConfig,
  VALLEY_COLD_POOL_BOUNDS,
} from './calibration';
import { clamp } from './units';

const EARTH_RADIUS_KM = 6371.0088;
const EARTH_RADIUS_M = 6371008.8;
export const INNER_RADIUS_KM = 1.0;
export const OUTER_RADIUS_KM = 3.0;
export const OVERPASS_SCAN_RADIUS_M = 200;
export const COLD_POOL_RELIEF_THRESHOLD_METERS = 30.0;
const METERS_TO_FEET = 3.28084;
const OVERPASS_TIMEOUT_MS = 7500;
const OPEN_METEO_TIMEOUT_MS = 10000;

export interface LatLon {
  latDeg: number;
  lonDeg: number;
}

export interface OverpassSectorObservation {
  localObstruction: LocalObstructionType;
  proximity: ObstructionProximity;
  buildingCount: number;
  woodCount: number;
  treeCount: number;
  waterCount: number;
  closestWaterMeters: number | null;
  closestFeatureMeters: number | null;
  summary: string;
}

export interface OverpassScanResult {
  success: boolean;
  sectors: Partial<Record<CompassSector8, OverpassSectorObservation>>;
  totalBuildings: number;
  totalWoodFeatures: number;
  totalWaterFeatures: number;
  detectedWaterSectors2Km: CompassSector8[];
  detectedWaterSectors5Km: CompassSector8[];
  closestWaterDistanceMeters: number | null;
  fallbackReason?: string;
}

export interface TopographicCalibrationOutcome {
  updatedConfig: SiteCalibrationConfig;
  stationElevationMeters: number;
  demElevationMeters: number | null;
  maxRidgeReliefMeters: number;
  avgRidgeReliefMeters: number;
  detectedRidgeSectors: CompassSector8[];
  detectedHilltopSectors: CompassSector8[];
  detectedValleySectors: CompassSector8[];
  coldPoolAutoEnabled: boolean;
  adjustedSectorCount: number;
  mapScanIncluded: boolean;
  mapFallbackReason?: string;
  osmBuildingsDetected: number;
  osmWoodsDetected: number;
  summaryBanner: string;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDegrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

/**
 * Computes destination coordinates on a sphere from (latDeg, lonDeg) along bearingDeg (0=N, 90=E)
 * at distanceKm.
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
 * Computes Haversine surface distance (in meters) between two coordinates.
 */
export function haversineDistanceMeters(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number
): number {
  const dLat = toRadians(lat2Deg - lat1Deg);
  const dLon = toRadians(lon2Deg - lon1Deg);
  const lat1 = toRadians(lat1Deg);
  const lat2 = toRadians(lat2Deg);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

/**
 * Computes initial true compass bearing (0..360°) from point 1 to point 2.
 */
export function initialBearingDegrees(
  lat1Deg: number,
  lon1Deg: number,
  lat2Deg: number,
  lon2Deg: number
): number {
  const lat1 = toRadians(lat1Deg);
  const lat2 = toRadians(lat2Deg);
  const dLon = toRadians(lon2Deg - lon1Deg);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((toDegrees(Math.atan2(y, x)) % 360) + 360) % 360;
}

/**
 * Builds the 17-point coordinate sampling grid:
 * - Index 0: station coordinates
 * - Indices 1..8: N, NE, E, SE, S, SW, W, NW at 1.0 km
 * - Indices 9..16: N, NE, E, SE, S, SW, W, NW at 3.0 km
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
 * Queries OpenStreetMap Overpass API directly from the browser for buildings and forested/wooded
 * polygons within 200 m of the station coordinates. Always resolves gracefully (never throws)
 * so terrain-only calibration proceeds smoothly if Overpass times out or is rate-limited.
 */
export async function fetchOverpassLocalObstructions(
  latDeg: number,
  lonDeg: number
): Promise<OverpassScanResult> {
  const latStr = latDeg.toFixed(6);
  const lonStr = lonDeg.toFixed(6);
  // 200m local buildings, trees, woods, and water fetch + 5km major water bodies (coastline, bay, lakes/seas)
  const query = `[out:json][timeout:6];(way(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["building"];way(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["natural"="wood"];way(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["landuse"="forest"];relation(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["natural"="wood"];relation(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["landuse"="forest"];node(around:120,${latStr},${lonStr})["natural"="tree"];way(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["natural"~"water|coastline|bay"];relation(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["natural"~"water|coastline|bay"];way(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["water"="lake"];way(around:${OVERPASS_SCAN_RADIUS_M},${latStr},${lonStr})["waterway"~"river|riverbank"];way(around:5000,${latStr},${lonStr})["natural"~"coastline|bay"];relation(around:5000,${latStr},${lonStr})["natural"~"coastline|bay"];way(around:5000,${latStr},${lonStr})["water"~"lake|reservoir|bay|lagoon|sea|ocean"];relation(around:5000,${latStr},${lonStr})["water"~"lake|reservoir|bay|lagoon|sea|ocean"];);out center tags;`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);

  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Accept: 'application/json',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        success: false,
        sectors: {},
        totalBuildings: 0,
        totalWoodFeatures: 0,
        totalWaterFeatures: 0,
        detectedWaterSectors2Km: [],
        detectedWaterSectors5Km: [],
        closestWaterDistanceMeters: null,
        fallbackReason: `Overpass returned HTTP ${res.status}`,
      };
    }

    const json = await res.json().catch(() => null);
    const elements: any[] = Array.isArray(json?.elements) ? json.elements : [];

    type Accumulator = {
      buildingCount: number;
      closestBuildingM: number;
      woodCount: number;
      closestWoodM: number;
      treeCount: number;
      closestTreeM: number;
      waterCount: number;
      closestWaterM: number;
    };

    const buckets: Record<CompassSector8, Accumulator> = {} as Record<CompassSector8, Accumulator>;
    for (const sec of COMPASS_SECTORS_8) {
      buckets[sec] = {
        buildingCount: 0,
        closestBuildingM: Infinity,
        woodCount: 0,
        closestWoodM: Infinity,
        treeCount: 0,
        closestTreeM: Infinity,
        waterCount: 0,
        closestWaterM: Infinity,
      };
    }

    let totalBuildings = 0;
    let totalWoodFeatures = 0;
    let totalWaterFeatures = 0;
    const water2KmSet = new Set<CompassSector8>();
    const water5KmSet = new Set<CompassSector8>();
    let closestWaterDistanceMeters: number | null = null;

    for (const el of elements) {
      const fLat = typeof el?.center?.lat === 'number' ? el.center.lat : el?.lat;
      const fLon = typeof el?.center?.lon === 'number' ? el.center.lon : el?.lon;
      if (typeof fLat !== 'number' || typeof fLon !== 'number') continue;

      const distM = haversineDistanceMeters(latDeg, lonDeg, fLat, fLon);
      if (!Number.isFinite(distM) || distM < 5 || distM > 5200) continue;

      const bearing = initialBearingDegrees(latDeg, lonDeg, fLat, fLon);
      const sector = sectorFromDegrees(bearing);
      const tags = el?.tags ?? {};
      const acc = buckets[sector];

      const isMajorWater =
        tags.natural === 'coastline' ||
        tags.natural === 'bay' ||
        (typeof tags.water === 'string' &&
          /^(lake|reservoir|bay|lagoon|sea|ocean)$/i.test(tags.water));
      const isLocalWater =
        isMajorWater ||
        tags.natural === 'water' ||
        tags.waterway === 'river' ||
        tags.waterway === 'riverbank';

      if (isLocalWater) {
        totalWaterFeatures += 1;
        if (distM <= OVERPASS_SCAN_RADIUS_M + 25) {
          acc.waterCount += 1;
          if (distM < acc.closestWaterM) acc.closestWaterM = distM;
        }
        if (isMajorWater || distM <= OVERPASS_SCAN_RADIUS_M + 25) {
          if (distM <= 2000) water2KmSet.add(sector);
          if (distM <= 5000) water5KmSet.add(sector);
          if (closestWaterDistanceMeters === null || distM < closestWaterDistanceMeters) {
            closestWaterDistanceMeters = Math.round(distM);
          }
        }
        continue;
      }

      if (distM > OVERPASS_SCAN_RADIUS_M + 25) continue;

      if (tags.natural === 'wood' || tags.landuse === 'forest') {
        acc.woodCount += 1;
        totalWoodFeatures += 1;
        if (distM < acc.closestWoodM) acc.closestWoodM = distM;
      } else if (tags.natural === 'tree') {
        acc.treeCount += 1;
        totalWoodFeatures += 1;
        if (distM < acc.closestTreeM) acc.closestTreeM = distM;
      } else if (tags.building) {
        acc.buildingCount += 1;
        totalBuildings += 1;
        if (distM < acc.closestBuildingM) acc.closestBuildingM = distM;
      }
    }

    const sectors: Partial<Record<CompassSector8, OverpassSectorObservation>> = {};
    for (const sec of COMPASS_SECTORS_8) {
      const acc = buckets[sec];
      let localObstruction = LocalObstructionType.NONE_OPEN;
      let proximity = ObstructionProximity.FAR_LOW;
      let closestFeatureMeters: number | null = null;
      let summary = 'Open (no nearby OSM structures/woods)';

      if (acc.woodCount >= 2 || (acc.woodCount >= 1 && acc.closestWoodM <= 95)) {
        localObstruction = LocalObstructionType.DENSE_TREE_LINE;
        proximity =
          acc.closestWoodM <= 65 ? ObstructionProximity.CLOSE_TALL : ObstructionProximity.FAR_LOW;
        closestFeatureMeters = Math.round(acc.closestWoodM);
        summary = `Forest/woodland (${Math.round(acc.closestWoodM)} m)`;
      } else if (acc.woodCount >= 1 || acc.treeCount >= 2) {
        localObstruction = LocalObstructionType.SCATTERED_TREES;
        const nearestTree = Math.min(acc.closestWoodM, acc.closestTreeM);
        proximity =
          nearestTree <= 55 ? ObstructionProximity.CLOSE_TALL : ObstructionProximity.FAR_LOW;
        closestFeatureMeters = Number.isFinite(nearestTree) ? Math.round(nearestTree) : null;
        summary =
          acc.woodCount >= 1
            ? `Wooded edge (${Math.round(acc.closestWoodM)} m)`
            : `${acc.treeCount} mapped trees (${Math.round(acc.closestTreeM)} m)`;
      } else if (acc.buildingCount >= 1 && acc.closestBuildingM <= 140) {
        localObstruction = LocalObstructionType.NEIGHBOR_HOUSE;
        proximity =
          acc.closestBuildingM <= 45
            ? ObstructionProximity.CLOSE_TALL
            : ObstructionProximity.FAR_LOW;
        closestFeatureMeters = Math.round(acc.closestBuildingM);
        summary =
          acc.buildingCount === 1
            ? `1 building (${Math.round(acc.closestBuildingM)} m)`
            : `${acc.buildingCount} buildings (nearest ${Math.round(acc.closestBuildingM)} m)`;
      } else if (acc.waterCount >= 1 && Number.isFinite(acc.closestWaterM)) {
        closestFeatureMeters = Math.round(acc.closestWaterM);
        summary = `Open water fetch (${Math.round(acc.closestWaterM)} m)`;
      }

      sectors[sec] = {
        localObstruction,
        proximity,
        buildingCount: acc.buildingCount,
        woodCount: acc.woodCount,
        treeCount: acc.treeCount,
        waterCount: acc.waterCount,
        closestWaterMeters: Number.isFinite(acc.closestWaterM) ? Math.round(acc.closestWaterM) : null,
        closestFeatureMeters,
        summary,
      };
    }

    return {
      success: true,
      sectors,
      totalBuildings,
      totalWoodFeatures,
      totalWaterFeatures,
      detectedWaterSectors2Km: COMPASS_SECTORS_8.filter((s) => water2KmSet.has(s)),
      detectedWaterSectors5Km: COMPASS_SECTORS_8.filter((s) => water5KmSet.has(s)),
      closestWaterDistanceMeters,
    };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    return {
      success: false,
      sectors: {},
      totalBuildings: 0,
      totalWoodFeatures: 0,
      totalWaterFeatures: 0,
      detectedWaterSectors2Km: [],
      detectedWaterSectors5Km: [],
      closestWaterDistanceMeters: null,
      fallbackReason: isAbort
        ? 'OSM Overpass request timed out'
        : 'OSM Overpass unavailable',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Pure topographic + OSM feature classifier mapping the 17 elevation samples (station + 8x1km + 8x3km),
 * optional Overpass 200m local obstruction scan, and station sensor AGL into a complete SiteCalibrationConfig.
 */
export function computeGpsTopographicCalibration(params: {
  stationId: number | null;
  stationElevationFallbackMeters: number | null;
  sensorAglMeters: number | null;
  elevations17Meters: number[];
  existingCalibration?: SiteCalibrationConfig;
  preserveLocalObstructions?: boolean;
  overpassScan?: OverpassScanResult | null;
  nowMs?: number;
}): TopographicCalibrationOutcome {
  const {
    stationId,
    stationElevationFallbackMeters,
    sensorAglMeters,
    elevations17Meters,
    existingCalibration = DEFAULT_SITE_CALIBRATION,
    preserveLocalObstructions = false,
    overpassScan = null,
    nowMs = Date.now(),
  } = params;

  if (elevations17Meters.length !== 17) {
    throw new Error(
      `Expected 17 elevation samples (station + 8x1km + 8x3km), received ${elevations17Meters.length}`
    );
  }

  const demStationElev = Number.isFinite(elevations17Meters[0]) ? elevations17Meters[0] : null;
  const fallbackElev =
    stationElevationFallbackMeters != null && Number.isFinite(stationElevationFallbackMeters)
      ? stationElevationFallbackMeters
      : null;
  // Primary reference baseline: official WeatherFlow station elevation; DEM is secondary fallback
  const baseStationElevM = fallbackElev ?? demStationElev ?? 0.0;

  const sectorMap: Partial<Record<CompassSector8, SectorSiteCalibration>> = {};
  let maxRidgeReliefM = 0.0;
  let sumSectorPeakReliefM = 0.0;
  let risingSectorsOverThreshold = 0;
  let hilltopDropSectors = 0;

  COMPASS_SECTORS_8.forEach((sector, idx) => {
    const elev1Km = Number.isFinite(elevations17Meters[1 + idx])
      ? elevations17Meters[1 + idx]
      : baseStationElevM;
    const elev3Km = Number.isFinite(elevations17Meters[9 + idx])
      ? elevations17Meters[9 + idx]
      : baseStationElevM;
    const delta1Km = elev1Km - baseStationElevM;
    const delta3Km = elev3Km - baseStationElevM;
    const maxDelta = Math.max(delta1Km, delta3Km);
    const minDelta = Math.min(delta1Km, delta3Km);

    if (maxDelta > maxRidgeReliefM) {
      maxRidgeReliefM = maxDelta;
    }
    sumSectorPeakReliefM += Math.max(0, maxDelta);

    if (maxDelta > COLD_POOL_RELIEF_THRESHOLD_METERS) {
      risingSectorsOverThreshold += 1;
    }

    // Exact multi-radius macro terrain classification thresholds:
    // > +45 m          -> Mountain / Ridge
    // +15 m to +45 m   -> Rolling Hills
    // < -20 m          -> Exposed Ridge / Hilltop (station sits above surrounding terrain)
    // -20 m to +15 m   -> Open Plain
    let macroTerrain: MacroTerrainType;
    if (maxDelta > 45.0) {
      macroTerrain = MacroTerrainType.MOUNTAIN_RIDGE;
    } else if (maxDelta >= 15.0) {
      macroTerrain = MacroTerrainType.ROLLING_HILLS;
    } else if (minDelta < -20.0) {
      macroTerrain = MacroTerrainType.VALLEY_HOLLOW;
      hilltopDropSectors += 1;
    } else {
      macroTerrain = MacroTerrainType.OPEN_PLAIN;
    }

    const previousSector = getSectorCalibration(existingCalibration, sector);
    const osmSector = overpassScan?.success ? overpassScan.sectors[sector] : undefined;

    let localObstruction: LocalObstructionType;
    let proximity: ObstructionProximity;
    let osmObstructionSummary: string | null;

    if (preserveLocalObstructions) {
      localObstruction = previousSector.localObstruction;
      proximity = previousSector.proximity;
      osmObstructionSummary = osmSector?.summary ?? previousSector.osmObstructionSummary ?? null;
    } else if (osmSector) {
      localObstruction = osmSector.localObstruction;
      proximity = osmSector.proximity;
      osmObstructionSummary = osmSector.summary;
    } else {
      localObstruction = LocalObstructionType.NONE_OPEN;
      proximity = ObstructionProximity.CLOSE_TALL;
      osmObstructionSummary = null;
    }

    // Apply Open-Water smooth-fetch macro terrain (z0 = 0.0002 m) when 200 m OSM scan detects
    // unobstructed water bodies in this compass sector without rising terrain ahead.
    if (
      !preserveLocalObstructions &&
      osmSector &&
      osmSector.waterCount > 0 &&
      localObstruction === LocalObstructionType.NONE_OPEN &&
      maxDelta < 15.0
    ) {
      macroTerrain = MacroTerrainType.OPEN_WATER;
    }

    sectorMap[sector] = {
      macroTerrain,
      localObstruction,
      proximity,
      manualMultiplierOverride: null,
      gpsElevationDelta1KmM: Math.round(delta1Km * 10) / 10,
      gpsElevationDelta2KmM: Math.round(delta3Km * 10) / 10,
      gpsElevationDelta3KmM: Math.round(delta3Km * 10) / 10,
      osmObstructionSummary,
    };
  });

  const avgRidgeReliefM = sumSectorPeakReliefM / COMPASS_SECTORS_8.length;
  // Require a true enclosed valley/basin: surrounding terrain rises > +30 m (~100 ft)
  // across at least 3 compass directions AND fewer than 4 directions drop off as Exposed Ridge/Hilltop.
  const coldPoolAutoEnabled = risingSectorsOverThreshold >= 3 && hilltopDropSectors < 4;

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

  const adjustedSectorCount = COMPASS_SECTORS_8.filter((sec) =>
    sectorHasNonNeutralConfig(sectorMap[sec]!)
  ).length;

  const mapScanIncluded = Boolean(overpassScan?.success);
  const scanTitle = mapScanIncluded
    ? 'GPS Terrain & Map Scan Complete'
    : 'GPS Terrain Scan Complete';

  const detectedRidgeSectors = COMPASS_SECTORS_8.filter(
    (s) => sectorMap[s]?.macroTerrain === MacroTerrainType.MOUNTAIN_RIDGE
  );
  const detectedHilltopSectors = COMPASS_SECTORS_8.filter(
    (s) => sectorMap[s]?.macroTerrain === MacroTerrainType.VALLEY_HOLLOW
  );

  let reliefPhrase: string;
  if (coldPoolAutoEnabled) {
    reliefPhrase = `Valley Basin Detected (+${Math.round(maxRidgeReliefM)}m relief)`;
  } else if (detectedHilltopSectors.length >= 3) {
    reliefPhrase = 'Exposed Ridge / Hilltop Profile';
  } else {
    reliefPhrase = `Open / Moderate Terrain (+${Math.round(maxRidgeReliefM)}m max relief)`;
  }

  const sectorPhrase =
    adjustedSectorCount === 1 ? '1 sector adjusted' : `${adjustedSectorCount} sectors adjusted`;

  const summaryBanner = `${scanTitle} • ${reliefPhrase} • ${sectorPhrase}`;

  const updatedConfig: SiteCalibrationConfig = {
    ...existingCalibration,
    sectorCalibrations: sectorMap,
    sensorAglMeters: resolvedAgl,
    stationElevationMeters: Math.round(baseStationElevM * 10) / 10,
    demElevationMeters: demStationElev != null ? Math.round(demStationElev * 10) / 10 : null,
    detectedMaxRidgeReliefMeters: Math.round(maxRidgeReliefM * 10) / 10,
    detectedAvgRidgeReliefMeters: Math.round(avgRidgeReliefM * 10) / 10,
    gpsAutoCalibrated: true,
    gpsAutoCalibratedStationId: stationId,
    gpsAutoCalibratedAtMs: nowMs,
    gpsLastScanSummary: summaryBanner,
    gpsMapScanIncluded: mapScanIncluded,
    gpsAdjustedSectorCount: adjustedSectorCount,
    detectedWaterSectors2Km: mapScanIncluded
      ? overpassScan?.detectedWaterSectors2Km ?? []
      : existingCalibration.detectedWaterSectors2Km ?? [],
    detectedWaterSectors5Km: mapScanIncluded
      ? overpassScan?.detectedWaterSectors5Km ?? []
      : existingCalibration.detectedWaterSectors5Km ?? [],
    closestWaterDistanceMeters: mapScanIncluded
      ? overpassScan?.closestWaterDistanceMeters ?? null
      : existingCalibration.closestWaterDistanceMeters ?? null,
    hasManualEdits: false,
    valleyColdPool: updatedValleyConfig,
  };

  return {
    updatedConfig,
    stationElevationMeters: baseStationElevM,
    demElevationMeters: demStationElev,
    maxRidgeReliefMeters: maxRidgeReliefM,
    avgRidgeReliefMeters: avgRidgeReliefM,
    detectedRidgeSectors: getMountainRidgeSectors(updatedConfig),
    detectedHilltopSectors: getValleyHollowSectors(updatedConfig),
    detectedValleySectors: getValleyHollowSectors(updatedConfig),
    coldPoolAutoEnabled,
    adjustedSectorCount,
    mapScanIncluded,
    mapFallbackReason: overpassScan?.fallbackReason,
    osmBuildingsDetected: overpassScan?.totalBuildings ?? 0,
    osmWoodsDetected: overpassScan?.totalWoodFeatures ?? 0,
    summaryBanner,
  };
}

/**
 * Runs both the Open-Meteo Multi-Radius Elevation Scan (station + 8 sectors at 1.0 km & 3.0 km)
 * and the OpenStreetMap Overpass 200 m local obstruction scan in parallel directly from the browser.
 * If Overpass times out or fails, gracefully completes with terrain-only calibration.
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
    throw new Error(
      'Station GPS coordinates are required. Connect a station or enter latitude/longitude first.'
    );
  }

  const grid = buildSamplingGrid(lat, lon);
  const latsParam = grid.map((p) => p.latDeg.toFixed(5)).join(',');
  const lonsParam = grid.map((p) => p.lonDeg.toFixed(5)).join(',');

  const elevController = new AbortController();
  const elevTimeout = setTimeout(() => elevController.abort(), OPEN_METEO_TIMEOUT_MS);

  const elevationPromise = fetch(
    `https://api.open-meteo.com/v1/elevation?latitude=${encodeURIComponent(latsParam)}&longitude=${encodeURIComponent(lonsParam)}`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: elevController.signal,
    }
  )
    .then(async (res) => {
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
        throw new Error(
          `Incomplete elevation response (${Array.isArray(elevArr) ? elevArr.length : 0}/17 points)`
        );
      }
      return elevArr.slice(0, 17).map((v) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : stationConnection.elevationMeters ?? 0;
      });
    })
    .finally(() => clearTimeout(elevTimeout));

  // Run Overpass 200 m local obstruction scan concurrently (only skip fetch if user explicitly preserves obstructions? Actually still fetch so we can show feature hints, or skip when preserving — fetching in parallel adds 0 latency when fast!)
  const overpassPromise = preserveLocalObstructions
    ? Promise.resolve<OverpassScanResult>({
        success: false,
        sectors: {},
        totalBuildings: 0,
        totalWoodFeatures: 0,
        totalWaterFeatures: 0,
        detectedWaterSectors2Km: existingCalibration?.detectedWaterSectors2Km ?? [],
        detectedWaterSectors5Km: existingCalibration?.detectedWaterSectors5Km ?? [],
        closestWaterDistanceMeters: existingCalibration?.closestWaterDistanceMeters ?? null,
        fallbackReason: 'Manual obstructions preserved',
      })
    : fetchOverpassLocalObstructions(lat, lon);

  const [elevations, overpassScan] = await Promise.all([elevationPromise, overpassPromise]);

  return computeGpsTopographicCalibration({
    stationId: stationConnection.stationId,
    stationElevationFallbackMeters: stationConnection.elevationMeters,
    sensorAglMeters: stationConnection.sensorAglMeters,
    elevations17Meters: elevations,
    existingCalibration,
    preserveLocalObstructions,
    overpassScan,
  });
}
