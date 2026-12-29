export enum WindUnit {
  MPH = 'MPH',
  KNOTS = 'KNOTS',
}

export enum RollingWindWindow {
  ONE_HOUR = '1h',
  THREE_HOURS = '3h',
}

export enum HistoryRange {
  HOURS_24 = '24h',
  DAYS_7 = '7d',
  DAYS_30 = '30d',
  CUSTOM = 'Custom',
}

export enum StormInterval {
  ONE_HOUR = '1h',
  THREE_HOURS = '3h',
  SIX_HOURS = '6h',
  TWELVE_HOURS = '12h',
  TWENTY_FOUR_HOURS = '24h',
}

export enum CompassSector8 {
  N = 'N',
  NE = 'NE',
  E = 'E',
  SE = 'SE',
  S = 'S',
  SW = 'SW',
  W = 'W',
  NW = 'NW',
}

export const COMPASS_SECTORS_8: CompassSector8[] = [
  CompassSector8.N,
  CompassSector8.NE,
  CompassSector8.E,
  CompassSector8.SE,
  CompassSector8.S,
  CompassSector8.SW,
  CompassSector8.W,
  CompassSector8.NW,
];

export const SECTOR_CENTER_DEG: Record<CompassSector8, number> = {
  [CompassSector8.N]: 0,
  [CompassSector8.NE]: 45,
  [CompassSector8.E]: 90,
  [CompassSector8.SE]: 135,
  [CompassSector8.S]: 180,
  [CompassSector8.SW]: 225,
  [CompassSector8.W]: 270,
  [CompassSector8.NW]: 315,
};

export enum MacroTerrainType {
  OPEN_WATER = 'OPEN_WATER',
  OPEN_PLAIN = 'OPEN_PLAIN',
  ROLLING_HILLS = 'ROLLING_HILLS',
  MOUNTAIN_RIDGE = 'MOUNTAIN_RIDGE',
  VALLEY_HOLLOW = 'VALLEY_HOLLOW',
}

export enum ObstructionProximity {
  CLOSE_TALL = 'CLOSE_TALL',
  FAR_LOW = 'FAR_LOW',
}

export enum LocalObstructionType {
  NONE_OPEN = 'NONE_OPEN',
  NEIGHBOR_HOUSE = 'NEIGHBOR_HOUSE',
  SCATTERED_TREES = 'SCATTERED_TREES',
  DENSE_TREE_LINE = 'DENSE_TREE_LINE',
}

export enum ExposureSector {
  OPEN_FIELD = 'OPEN_FIELD',
  SUBURBAN = 'SUBURBAN',
  WOODED_LOT = 'WOODED_LOT',
  CUSTOM_SECTOR = 'CUSTOM_SECTOR',
}

export enum ThermalComfortMode {
  WIND_CHILL = 'WIND_CHILL',
  HEAT_INDEX = 'HEAT_INDEX',
  FEELS_LIKE = 'FEELS_LIKE',
}

export enum FeelsLikeMode {
  MICROCLIMATE = 'MICROCLIMATE',
  PURE_NWS = 'PURE_NWS',
}

export enum WindAlertSource {
  ADJUSTED_10M = 'ADJUSTED_10M',
  RAW_SENSOR = 'RAW_SENSOR',
}

export enum BatteryHealthStatus {
  SOLAR_CHARGING = 'SOLAR_CHARGING',
  NORMAL_RESERVE = 'NORMAL_RESERVE',
  LOW_VOLTAGE = 'LOW_VOLTAGE',
}

export enum PrecipitationPhase {
  DRY = 'DRY',
  RAIN = 'RAIN',
  COLD_RAIN = 'COLD_RAIN',
  WINTRY_MIX = 'WINTRY_MIX',
  SLEET = 'SLEET',
  FREEZING_RAIN = 'FREEZING_RAIN',
  SNOW = 'SNOW',
}

export enum SurfaceHazardRisk {
  NONE = 'NONE',
  FROST = 'FROST',
  BLACK_ICE = 'BLACK_ICE',
}

export enum StormConditionLevel {
  QUIET = 'QUIET',
  ADVISORY = 'ADVISORY',
  WATCH = 'WATCH',
  WARNING = 'WARNING',
}

export enum FrontalRegime {
  NONE = 'NONE',
  APPROACHING_SYSTEM = 'APPROACHING_SYSTEM',
  RIDGE_RETURN_FLOW = 'RIDGE_RETURN_FLOW',
  COLD_FRONT = 'COLD_FRONT',
  WARM_FRONT = 'WARM_FRONT',
  OCCLUDED_FRONT = 'OCCLUDED_FRONT',
  DRY_FRONT = 'DRY_FRONT',
  STATIONARY_BOUNDARY = 'STATIONARY_BOUNDARY',
  FRONTAL_PASSAGE = 'FRONTAL_PASSAGE',
}

export enum BoundaryLayerState {
  SATURATED_FOG_LAYER = 'SATURATED_FOG_LAYER',
  SURFACE_COLD_POOL_INVERSION = 'SURFACE_COLD_POOL_INVERSION',
  CAPPED_STABLE_LAYER = 'CAPPED_STABLE_LAYER',
  WELL_MIXED_BOUNDARY_LAYER = 'WELL_MIXED_BOUNDARY_LAYER',
}

export enum SynopticPressureRegime {
  HIGH_PRESSURE_RIDGE = 'HIGH_PRESSURE_RIDGE',
  HIGH_PRESSURE_RELAXING = 'HIGH_PRESSURE_RELAXING',
  BROAD_LOW_TROUGH = 'BROAD_LOW_TROUGH',
  NEUTRAL = 'NEUTRAL',
}

export enum StormSystemLifecycleStage {
  ALL_CLEAR = 'ALL_CLEAR',
  APPROACHING_SYSTEM = 'APPROACHING_SYSTEM',
  ACTIVE_PRECIPITATION = 'ACTIVE_PRECIPITATION',
  ACTIVE_SYSTEM_BREAK = 'ACTIVE_SYSTEM_BREAK',
}

export enum CoolingRegime {
  MIXED_BOUNDARY = 'MIXED_BOUNDARY',
  SATURATED_EVAPORATIVE = 'SATURATED_EVAPORATIVE',
  VALLEY_COLD_POOL = 'VALLEY_COLD_POOL',
  RADIATIONAL_COOLING = 'RADIATIONAL_COOLING',
  COLD_AIR_ADVECTION = 'COLD_AIR_ADVECTION',
}

export enum ValleyColdPoolStage {
  INACTIVE = 'INACTIVE',
  STAGE_1_INVERSION = 'STAGE_1_INVERSION',
  STAGE_2_SATURATION = 'STAGE_2_SATURATION',
}

export interface FrontalBoundaryAnalysis {
  regime: FrontalRegime;
  label: string;
  windShiftDeg: number;
  windShiftType: 'veering' | 'backing' | 'steady';
  fromCardinal: string;
  toCardinal: string;
  dewPointDeltaF: number;
  tempDeltaF: number;
  pressureRateInHgHr: number;
  pressureTroughDropInHg: number;
  pressureReboundInHg: number;
  hasFallThenRiseInflection: boolean;
  gustSurgeMph: number;
  oscillationDeg: number;
  summary: string;
}

export interface ApproachingSystemAnalysis {
  active: boolean;
  blockedBySolarTide: boolean;
  highPressureRelaxing?: boolean;
  isRapidDrop?: boolean;
  pressureDelta3HrInHg: number;
  pressureDelta1HrInHg: number;
  triggerReason: string | null;
  summary: string;
}

export interface StormSystemLifecycleAnalysis {
  stage: StormSystemLifecycleStage;
  rainAccum2HrIn: number;
  minutesSinceLastRain: number | null;
  isCleanDeparture: boolean;
  headline: string | null;
  summary: string;
}

export interface SquallLineAnalysis {
  active: boolean;
  windShift30mDeg: number;
  tempDelta30mF: number;
  pressureDelta30mInHg: number;
  rawPeakGust30mMph: number;
  est10mPeakGust30mMph: number;
  summary: string;
}

export interface GustyConditionsAnalysis {
  active: boolean;
  gustFactor: number;
  rawPeakGustMph: number;
  est10mPeakGustMph: number;
  lowLevelShearWatchActive: boolean;
  shearDeltaMph: number;
  summary: string;
}

export interface SeaLakeBreezeAnalysis {
  active: boolean;
  waterSector: CompassSector8 | null;
  windShift60mDeg: number;
  tempDelta60mF: number;
  humidityDelta60mPct: number;
  summary: string;
}

export interface LakeEffectSnowAnalysis {
  active: boolean;
  waterSectors: CompassSector8[];
  airTempF: number;
  wetBulbTempF: number;
  est10mWindMph: number;
  cloudBaseFt: number | null;
  relativeHumidityPct: number;
  isActivePrecip: boolean;
  summary: string;
}

export interface SevereConvectiveAnalysis {
  active: boolean;
  pressureDelta15mInHg: number;
  windShift15mDeg: number;
  rawPeakGustMph: number;
  est10mPeakGustMph: number;
  closestStrikeMi: number | null;
  summary: string;
}

export interface TropicalStormWatchAnalysis {
  active: boolean;
  severity: 'none' | 'tropical_storm' | 'hurricane_gale';
  pressureDelta1HrInHg: number;
  pressureDelta3HrInHg: number;
  est10mPeakGustMph: number;
  label: string;
  summary: string;
}

export interface DownslopeWarmingAnalysis {
  active: boolean;
  maxReliefFt: number;
  est10mWindMph: number;
  tempDelta1HrF: number;
  humidityDelta1HrPct: number;
  label: string;
  summary: string;
}

export enum WindRoseMetric {
  SUSTAINED = 'SUSTAINED',
  GUST = 'GUST',
}

export interface SectorSiteCalibration {
  macroTerrain: MacroTerrainType;
  localObstruction: LocalObstructionType;
  proximity: ObstructionProximity;
  manualMultiplierOverride: number | null;
  gpsElevationDelta1KmM: number | null;
  gpsElevationDelta2KmM: number | null;
  gpsElevationDelta3KmM?: number | null;
  osmObstructionSummary?: string | null;
}

export interface ValleyColdPoolConfig {
  enabled: boolean;
  elevationOffsetFt: number;
  calmWindThresholdMph: number;
  dewPointSpreadThresholdF: number;
}

export interface SiteCalibrationConfig {
  sectorCalibrations: Partial<Record<CompassSector8, SectorSiteCalibration>>;
  trueNorthOffsetDeg: number;
  sensorAglMeters: number | null;
  stationElevationMeters: number | null;
  demElevationMeters?: number | null;
  detectedMaxRidgeReliefMeters: number | null;
  detectedAvgRidgeReliefMeters?: number | null;
  gpsAutoCalibrated: boolean;
  gpsAutoCalibratedStationId: number | null;
  gpsAutoCalibratedAtMs: number | null;
  gpsLastScanSummary?: string | null;
  gpsMapScanIncluded?: boolean;
  gpsAdjustedSectorCount?: number;
  detectedWaterSectors2Km?: CompassSector8[];
  detectedWaterSectors5Km?: CompassSector8[];
  closestWaterDistanceMeters?: number | null;
  hasManualEdits: boolean;
  rainGaugeMultiplier: number;
  valleyColdPool: ValleyColdPoolConfig;
}

export interface StationConnectionConfig {
  stationName: string;
  deviceName?: string;
  stationId: number | null;
  deviceId: number | null;
  sensorSerial: string;
  latitudeDeg: number | null;
  longitudeDeg: number | null;
  elevationMeters: number | null;
  sensorAglMeters: number | null;
  timezoneId: string;
}

export interface TempestPreferences {
  personalAccessToken: string;
  stationConnection: StationConnectionConfig;
  windUnit: WindUnit;
  darkModeEnabled: boolean;
  isCompass10mMode: boolean;
  feelsLikeMode: FeelsLikeMode;
  openTerrainTrim: number;
  rainCalibrationTrim: number;
  alertsEnabled: boolean;
  browserNotificationsEnabled: boolean;
  severeConvectiveRiskEnabled: boolean;
  windAlertSource: WindAlertSource;
  gustThresholdMph: number;
  lightningAlertDistanceMi: number;
  compassArrowColor: string;
  siteCalibration: SiteCalibrationConfig;
}

export type StreamStatus =
  | { kind: 'unconfigured' }
  | { kind: 'connecting' }
  | { kind: 'connected' }
  | { kind: 'reconnecting'; attempt: number }
  | { kind: 'error'; message: string };

export interface LiveWindTick {
  speedMph: number;
  gustMph: number;
  lullMph: number;
  avg1mMph: number;
  directionDeg: number;
  peakGustDirectionDeg?: number;
  peakGustTimestampMs?: number;
  beaufortDescription: string;
  lastUpdatedMs: number;
}

export interface RapidWindGustSpike {
  timestampMs: number;
  gustMph: number;
  avgMph: number;
  directionDeg: number;
}

export interface WindSample {
  timestampMs: number;
  sustainedMph: number;
  gustMph: number;
  lullMph: number;
  directionDeg: number;
}

export interface WindTelemetry {
  stationName: string;
  windSpeedMph: number;
  windGustMph: number;
  windLullMph: number;
  windAvg1mMph: number;
  windDirectionDeg: number;
  airTempF: number;
  feelsLikeF: number;
  dewPointF: number;
  relativeHumidityPct: number;
  stationPressureMb: number;
  wetBulbTempF: number;
  deltaTF: number;
  pressureInHg: number;
  pressureTrend: string;
  uvIndex: number;
  solarRadiationWm2: number;
  illuminanceLux: number;
  rainTodayIn: number;
  batteryVolts: number;
  lastUpdatedMs: number;
  isVerifiedLive: boolean;
}

export interface HistoryPoint {
  timestampMs: number;
  avgMph: number;
  lullMph: number;
  gustMph: number;
  directionDeg: number;
  rawRainIn: number;
  localDayRainIn?: number | null;
  calibratedRainBaseIn: number;
  pressureInHg: number | null;
  dewPointF: number | null;
  airTempF?: number | null;
  relativeHumidityPct?: number | null;
  stationPressureMb?: number | null;
  solarRadiationWm2?: number | null;
}

export interface StormObservation {
  timestampMs: number;
  avgMph: number;
  lullMph: number;
  gustMph: number;
  directionDeg: number;
  pressureInHg: number;
  stationPressureMb: number;
  airTempF: number | null;
  relativeHumidityPct: number | null;
  dewPointF: number | null;
  wetBulbTempF: number | null;
  deltaTF: number | null;
  solarRadiationWm2: number | null;
  illuminanceLux: number | null;
  uvIndex?: number | null;
  batteryVolts?: number | null;
  rainIntervalIn: number;
  localDayRainIn?: number | null;
  rainRateInHr: number;
  lightningCount: number;
  lightningAvgDistanceMi: number | null;
  isRawObsSt: boolean;
  isVerifiedLive: boolean;
}

export interface LightningStrikeEvent {
  timestampMs: number;
  distanceMi: number;
  energy: number;
}

export interface DistributionBin {
  label: string;
  minMph: number;
  maxMph: number;
  count: number;
  pct: number;
}

export interface WmoPressureTendency {
  code: number;
  label: string;
  shortLabel: string;
  detail: string;
}

export interface Rolling1hPeakGustSummary {
  rawPeakGustMph: number;
  rawPeakDirectionDeg: number;
  rawPeakTimestampMs: number | null;
  est10mPeakGustMph: number;
  est10mPeakDirectionDeg: number;
  est10mPeakTimestampMs: number | null;
  rawGustForEstPeakMph: number;
  est10mForRawPeakMph?: number;
  sampleCount: number;
}

export interface StormTelemetrySummary {
  interval: StormInterval;
  windPoints: HistoryPoint[];
  observations: StormObservation[];
  committedPeakGustMph: number;
  peakGustDirectionDeg: number;
  peakGustTimestampMs: number | null;
  peak10mGustMph: number;
  peak10mGustDirectionDeg: number;
  peak10mGustTimestampMs: number | null;
  avgWindMph: number;
  liveRainRateInHr: number;
  rainAccumIn: number;
  rainAccum1HrIn: number;
  rainAccum2HrIn: number;
  rainAccum3HrIn: number;
  rainAccum6HrIn: number;
  rainAccum12HrIn: number;
  calibratedRainAccumBaseIn: number;
  calibratedRainAccum1HrBaseIn: number;
  calibratedRainAccum3HrBaseIn: number;
  calibratedRainAccum6HrBaseIn: number;
  pressureDelta1HrInHg: number;
  pressureDelta3HrInHg: number;
  pressureDelta30mInHg: number;
  wmoPressureTendency: WmoPressureTendency;
  tempDeltaF: number;
  tempDelta30mF: number;
  tempDelta3HrF: number;
  dewPointDelta1HrF: number;
  dewPointDelta3HrF: number;
  dewPointDeltaWindowF: number;
  windShift30mDeg: number;
  overcastContinuousMinutes: number;
  isHapticPrecipOnsetActive: boolean;
  hasRecentRain10m: boolean;
  isActiveHapticRain: boolean;
  heavyRainWatchActive: boolean;
  isDewPointSpreadNarrowing: boolean;
  isValleyColdPool: boolean;
  valleyColdPoolStage: ValleyColdPoolStage;
  valleyBasinCoolingOffsetF: number;
  valleyFeelsLikeOffsetF: number;
  isColdAirAdvection: boolean;
  frontalBoundary: FrontalBoundaryAnalysis;
  approachingSystem: ApproachingSystemAnalysis;
  stormLifecycle: StormSystemLifecycleAnalysis;
  squallLine: SquallLineAnalysis;
  gustyConditions: GustyConditionsAnalysis;
  seaLakeBreeze: SeaLakeBreezeAnalysis;
  lakeEffectSnow: LakeEffectSnowAnalysis;
  severeConvective: SevereConvectiveAnalysis;
  tropicalStormWatch: TropicalStormWatchAnalysis;
  downslopeWarming: DownslopeWarmingAnalysis;
  hasConfirmedLightning: boolean;
  lightningStrikeCount: number;
  closestStrikeMi: number | null;
  recentStrikes: LightningStrikeEvent[];
}

export interface ThermalComfortIndex {
  mode: ThermalComfortMode;
  indexTempF: number;
  airTempF: number;
  windSpeedMph: number;
  effectLabel: string;
  advisory: string;
}

export interface SkyCoverEstimate {
  label: string;
  clearSkyRatio: number | null;
  isNight: boolean;
  solarElevationDeg?: number;
  clearSkyWm2?: number;
}

export interface UpperAirColumnData {
  temp850hPaF: number;
  temp925hPaF: number;
  freezingLevelFt: number;
  timestampMs: number;
  fetchedAtMs: number;
}

export interface PrecipitationPhaseAnalysis {
  activePhase: PrecipitationPhase;
  label: string;
  shortLabel: string;
  potentialPhaseLabel: string;
  isWintryPotential: boolean;
  isFreezingPotential: boolean;
  warmNoseGateOpen: boolean;
  boundaryLayerState: BoundaryLayerState;
  boundaryLayerLabel: string;
  coolingRegime: CoolingRegime;
  coolingRegimeLabel: string;
  valleyColdPoolStage: ValleyColdPoolStage;
  valleyColdPoolBadgeLabel: string | null;
  valleyColdPoolPillLabel: string | null;
  dewPointSpreadF: number;
  fogRisk: boolean;
  isActiveFog: boolean;
  basinReliefFt: number;
  basinCoolingOffsetF: number;
  valleyFeelsLikeOffsetF: number;
  cloudBaseStatus: string;
  cloudBaseFt: number | null;
  surfaceHazard: SurfaceHazardRisk;
  lakeEffectSnowRisk?: boolean;
  lakeEffectSnowSummary?: string | null;
  upperAirData?: UpperAirColumnData | null;
  upperAirSummaryLine?: string | null;
  rationale: string;
  transitionForecast: string;
}

export interface InAppAlert {
  id: string;
  eventKey?: string;
  source?: 'live' | 'backfill';
  level: 'warning' | 'watch' | 'info';
  title: string;
  message: string;
  timestampMs: number;
}

export const STATION_UNCONFIGURED_PLACEHOLDER = '--';

export const DEFAULT_VALLEY_COLD_POOL_CONFIG: ValleyColdPoolConfig = {
  enabled: false,
  elevationOffsetFt: 300,
  calmWindThresholdMph: 4.5,
  dewPointSpreadThresholdF: 3.0,
};

export const DEFAULT_SITE_CALIBRATION: SiteCalibrationConfig = {
  sectorCalibrations: {},
  trueNorthOffsetDeg: 0,
  sensorAglMeters: null,
  stationElevationMeters: null,
  demElevationMeters: null,
  detectedMaxRidgeReliefMeters: null,
  detectedAvgRidgeReliefMeters: null,
  gpsAutoCalibrated: false,
  gpsAutoCalibratedStationId: null,
  gpsAutoCalibratedAtMs: null,
  gpsLastScanSummary: null,
  gpsMapScanIncluded: false,
  gpsAdjustedSectorCount: 0,
  detectedWaterSectors2Km: [],
  detectedWaterSectors5Km: [],
  closestWaterDistanceMeters: null,
  hasManualEdits: false,
  rainGaugeMultiplier: 1.0,
  valleyColdPool: { ...DEFAULT_VALLEY_COLD_POOL_CONFIG },
};

// Strictly blank station fields by default
export const BLANK_STATION_CONNECTION: StationConnectionConfig = {
  stationName: '',
  deviceName: '',
  stationId: null,
  deviceId: null,
  sensorSerial: '',
  latitudeDeg: null,
  longitudeDeg: null,
  elevationMeters: null,
  sensorAglMeters: null,
  timezoneId: '',
};

export const DEFAULT_PREFERENCES: TempestPreferences = {
  personalAccessToken: '',
  stationConnection: { ...BLANK_STATION_CONNECTION },
  windUnit: WindUnit.MPH,
  darkModeEnabled: true,
  isCompass10mMode: false,
  feelsLikeMode: FeelsLikeMode.MICROCLIMATE,
  openTerrainTrim: 1.0,
  rainCalibrationTrim: 1.0,
  alertsEnabled: true,
  browserNotificationsEnabled: false,
  severeConvectiveRiskEnabled: true,
  windAlertSource: WindAlertSource.ADJUSTED_10M,
  gustThresholdMph: 15.0,
  lightningAlertDistanceMi: 15.0,
  compassArrowColor: '#38BDF8',
  siteCalibration: { ...DEFAULT_SITE_CALIBRATION },
};

export const EMPTY_TELEMETRY: WindTelemetry = {
  stationName: '',
  windSpeedMph: 0,
  windGustMph: 0,
  windLullMph: 0,
  windAvg1mMph: 0,
  windDirectionDeg: 0,
  airTempF: 65,
  feelsLikeF: 65,
  dewPointF: 48,
  relativeHumidityPct: 50,
  stationPressureMb: 1013.25,
  wetBulbTempF: 56,
  deltaTF: 9,
  pressureInHg: 29.92,
  pressureTrend: 'steady',
  uvIndex: 0,
  solarRadiationWm2: 0,
  illuminanceLux: 0,
  rainTodayIn: 0,
  batteryVolts: 0,
  lastUpdatedMs: 0,
  isVerifiedLive: false,
};

export const EMPTY_FRONTAL_BOUNDARY: FrontalBoundaryAnalysis = {
  regime: FrontalRegime.NONE,
  label: 'Steady Air Mass',
  windShiftDeg: 0,
  windShiftType: 'steady',
  fromCardinal: '—',
  toCardinal: '—',
  dewPointDeltaF: 0,
  tempDeltaF: 0,
  pressureRateInHgHr: 0,
  pressureTroughDropInHg: 0,
  pressureReboundInHg: 0,
  hasFallThenRiseInflection: false,
  gustSurgeMph: 0,
  oscillationDeg: 0,
  summary: 'Awaiting multi-hour observations to evaluate frontal shifts and barometric inflections.',
};

export const EMPTY_APPROACHING_SYSTEM: ApproachingSystemAnalysis = {
  active: false,
  blockedBySolarTide: false,
  highPressureRelaxing: false,
  isRapidDrop: false,
  pressureDelta3HrInHg: 0,
  pressureDelta1HrInHg: 0,
  triggerReason: null,
  summary: 'Barometer steady — no approaching system detected.',
};

export const EMPTY_STORM_LIFECYCLE: StormSystemLifecycleAnalysis = {
  stage: StormSystemLifecycleStage.ALL_CLEAR,
  rainAccum2HrIn: 0,
  minutesSinceLastRain: null,
  isCleanDeparture: false,
  headline: null,
  summary: 'No active storm system overhead.',
};

export const EMPTY_SQUALL_LINE: SquallLineAnalysis = {
  active: false,
  windShift30mDeg: 0,
  tempDelta30mF: 0,
  pressureDelta30mInHg: 0,
  rawPeakGust30mMph: 0,
  est10mPeakGust30mMph: 0,
  summary: 'No squall line or gust front signature.',
};

export const EMPTY_GUSTY_CONDITIONS: GustyConditionsAnalysis = {
  active: false,
  gustFactor: 1.0,
  rawPeakGustMph: 0,
  est10mPeakGustMph: 0,
  lowLevelShearWatchActive: false,
  shearDeltaMph: 0,
  summary: 'Steady boundary-layer flow.',
};

export const EMPTY_SEA_LAKE_BREEZE: SeaLakeBreezeAnalysis = {
  active: false,
  waterSector: null,
  windShift60mDeg: 0,
  tempDelta60mF: 0,
  humidityDelta60mPct: 0,
  summary: 'No onshore sea or lake breeze front detected.',
};

export const EMPTY_LAKE_EFFECT_SNOW: LakeEffectSnowAnalysis = {
  active: false,
  waterSectors: [],
  airTempF: 65,
  wetBulbTempF: 56,
  est10mWindMph: 0,
  cloudBaseFt: null,
  relativeHumidityPct: 50,
  isActivePrecip: false,
  summary: 'No lake-effect snow band signature.',
};

export const EMPTY_SEVERE_CONVECTIVE: SevereConvectiveAnalysis = {
  active: false,
  pressureDelta15mInHg: 0,
  windShift15mDeg: 0,
  rawPeakGustMph: 0,
  est10mPeakGustMph: 0,
  closestStrikeMi: null,
  summary: 'No severe convective or tornadic surface signature.',
};

export const EMPTY_TROPICAL_STORM_WATCH: TropicalStormWatchAnalysis = {
  active: false,
  severity: 'none',
  pressureDelta1HrInHg: 0,
  pressureDelta3HrInHg: 0,
  est10mPeakGustMph: 0,
  label: 'Clear',
  summary: 'No tropical or rapid-deepening pressure crash detected.',
};

export const EMPTY_DOWNSLOPE_WARMING: DownslopeWarmingAnalysis = {
  active: false,
  maxReliefFt: 0,
  est10mWindMph: 0,
  tempDelta1HrF: 0,
  humidityDelta1HrPct: 0,
  label: 'Inactive',
  summary: 'No downslope Foehn / Chinook compression warming signature.',
};

export const EMPTY_WMO_PRESSURE_TENDENCY: WmoPressureTendency = {
  code: 4,
  label: 'WMO 4 · Steady',
  shortLabel: 'Steady',
  detail: 'Awaiting 3h barometric history',
};

export const EMPTY_STORM_SUMMARY: StormTelemetrySummary = {
  interval: StormInterval.ONE_HOUR,
  windPoints: [],
  observations: [],
  committedPeakGustMph: 0,
  peakGustDirectionDeg: 0,
  peakGustTimestampMs: null,
  peak10mGustMph: 0,
  peak10mGustDirectionDeg: 0,
  peak10mGustTimestampMs: null,
  avgWindMph: 0,
  liveRainRateInHr: 0,
  rainAccumIn: 0,
  rainAccum1HrIn: 0,
  rainAccum2HrIn: 0,
  rainAccum3HrIn: 0,
  rainAccum6HrIn: 0,
  rainAccum12HrIn: 0,
  calibratedRainAccumBaseIn: 0,
  calibratedRainAccum1HrBaseIn: 0,
  calibratedRainAccum3HrBaseIn: 0,
  calibratedRainAccum6HrBaseIn: 0,
  pressureDelta1HrInHg: 0,
  pressureDelta3HrInHg: 0,
  pressureDelta30mInHg: 0,
  wmoPressureTendency: EMPTY_WMO_PRESSURE_TENDENCY,
  tempDeltaF: 0,
  tempDelta30mF: 0,
  tempDelta3HrF: 0,
  dewPointDelta1HrF: 0,
  dewPointDelta3HrF: 0,
  dewPointDeltaWindowF: 0,
  windShift30mDeg: 0,
  overcastContinuousMinutes: 0,
  isHapticPrecipOnsetActive: false,
  hasRecentRain10m: false,
  isActiveHapticRain: false,
  heavyRainWatchActive: false,
  isDewPointSpreadNarrowing: false,
  isValleyColdPool: false,
  valleyColdPoolStage: ValleyColdPoolStage.INACTIVE,
  valleyBasinCoolingOffsetF: 0,
  valleyFeelsLikeOffsetF: 0,
  isColdAirAdvection: false,
  frontalBoundary: EMPTY_FRONTAL_BOUNDARY,
  approachingSystem: EMPTY_APPROACHING_SYSTEM,
  stormLifecycle: EMPTY_STORM_LIFECYCLE,
  squallLine: EMPTY_SQUALL_LINE,
  gustyConditions: EMPTY_GUSTY_CONDITIONS,
  seaLakeBreeze: EMPTY_SEA_LAKE_BREEZE,
  lakeEffectSnow: EMPTY_LAKE_EFFECT_SNOW,
  severeConvective: EMPTY_SEVERE_CONVECTIVE,
  tropicalStormWatch: EMPTY_TROPICAL_STORM_WATCH,
  downslopeWarming: EMPTY_DOWNSLOPE_WARMING,
  hasConfirmedLightning: false,
  lightningStrikeCount: 0,
  closestStrikeMi: null,
  recentStrikes: [],
};
