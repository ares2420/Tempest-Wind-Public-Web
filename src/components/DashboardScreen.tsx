import React, { useMemo } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BatteryCharging,
  Bell,
  BellOff,
  Droplets,
  Gauge,
  Snowflake,
  Sun,
  Thermometer,
} from 'lucide-react';
import {
  BatteryHealthStatus,
  CoolingRegime,
  DistributionBin,
  FeelsLikeMode,
  HistoryPoint,
  LiveWindTick,
  PrecipitationPhase,
  Rolling1hPeakGustSummary,
  RollingWindWindow,
  STATION_UNCONFIGURED_PLACEHOLDER,
  StormTelemetrySummary,
  StreamStatus,
  SurfaceHazardRisk,
  TempestPreferences,
  ThermalComfortMode,
  UpperAirColumnData,
  ValleyColdPoolStage,
  WindAlertSource,
  WindRoseMetric,
  WindSample,
  WindTelemetry,
  WindUnit,
} from '../engine/types';
import {
  compass10mGustMultiplier,
  compass10mSustainedMultiplier,
  estimateOpenTerrainWind,
} from '../engine/calibration';
import {
  batteryHealthLabel,
  calculateAirDensityKgM3,
  calculateThermalComfortIndex,
  classifyPrecipitationPhase,
  computeTaperedValleyFeelsLikeOffsetF,
  estimateSkyCover,
  isFrontalPassageRegime,
  resolveBatteryHealthStatus,
  resolveSynopticPressureRegime,
  surfaceHazardCompactLabel,
} from '../engine/meteorology';
import {
  beaufortDescriptionForMph,
  convertWindFromMph,
  formatNwsPeakStamp,
  formatWindValue,
  windUnitLabel,
} from '../engine/units';
import { AllInOneCompassDial } from './AllInOneCompassDial';
import {
  CompassScalePillToggle,
  PrecipitationTypePill,
  StreamStatusInline,
  UnitPillToggle,
} from './SegmentedControls';
import { WindRoseCard } from './WindRoseCard';
import {
  DashboardCalibratedRainCard,
  GustAnalyticsCard,
  OpenTerrainWindCard,
  RecentGustHistoryBar,
} from './AnalyticsCards';

interface DashboardScreenProps {
  preferences: TempestPreferences;
  telemetry: WindTelemetry;
  liveTick: LiveWindTick;
  rolling1hPeak: Rolling1hPeakGustSummary;
  recentSamples: WindSample[];
  stormSummary: StormTelemetrySummary;
  upperAirData?: UpperAirColumnData | null;
  streamStatus: StreamStatus;
  dashboardRollingRosePoints: HistoryPoint[];
  dashboardRoseWindow: RollingWindWindow;
  isStormLoading: boolean;
  isPressureFallWatchActive: boolean;
  todayCalibratedRainBaseIn: number;
  gustDistribution24h: DistributionBin[];
  windDistribution24h: DistributionBin[];
  peak24hGustMph: number;
  peak24hGustDirectionDeg?: number;
  peak24hGustTimestampMs?: number | null;
  peak24hWindMph: number;
  adjustedGustDistribution24h: DistributionBin[];
  adjustedWindDistribution24h: DistributionBin[];
  adjustedPeak24hGustMph: number;
  adjustedPeak24hGustDirectionDeg?: number;
  adjustedPeak24hGustTimestampMs?: number | null;
  adjustedPeak24hWindMph: number;
  sampleCount24h: number;
  onSelectCompass10mMode: (is10m: boolean) => void;
  onSelectFeelsLikeMode: (mode: FeelsLikeMode) => void;
  onSelectUnit: (unit: WindUnit) => void;
  onSelectRollingRoseWindow: (win: RollingWindWindow) => void;
  onToggleBrowserNotifications: () => void;
  onUpdateOpenTerrainTrim: (trim: number) => void;
  onUpdateRainCalibrationTrim: (trim: number) => void;
  onOpenHistory: () => void;
  onOpenStormCenter: () => void;
  onOpenSettings: () => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  preferences,
  telemetry,
  liveTick,
  rolling1hPeak,
  recentSamples,
  stormSummary,
  upperAirData = null,
  streamStatus,
  dashboardRollingRosePoints,
  dashboardRoseWindow,
  isStormLoading,
  isPressureFallWatchActive,
  todayCalibratedRainBaseIn,
  gustDistribution24h,
  windDistribution24h,
  peak24hGustMph,
  peak24hGustDirectionDeg,
  peak24hGustTimestampMs,
  peak24hWindMph,
  adjustedGustDistribution24h,
  adjustedWindDistribution24h,
  adjustedPeak24hGustMph,
  adjustedPeak24hGustDirectionDeg,
  adjustedPeak24hGustTimestampMs,
  adjustedPeak24hWindMph,
  sampleCount24h,
  onSelectCompass10mMode,
  onSelectFeelsLikeMode,
  onSelectUnit,
  onSelectRollingRoseWindow,
  onToggleBrowserNotifications,
  onUpdateOpenTerrainTrim,
  onUpdateRainCalibrationTrim,
  onOpenHistory,
  onOpenStormCenter,
  onOpenSettings,
}) => {
  const {
    windUnit,
    isCompass10mMode,
    feelsLikeMode,
    openTerrainTrim,
    rainCalibrationTrim,
    alertsEnabled,
    browserNotificationsEnabled,
    windAlertSource,
    gustThresholdMph,
    lightningAlertDistanceMi,
    compassArrowColor,
    siteCalibration,
    stationConnection,
  } = preferences;

  const is10mAlertSource = windAlertSource !== WindAlertSource.RAW_SENSOR;

  const isConfigured = Boolean(
    preferences.personalAccessToken.trim() && stationConnection.deviceId
  );
  const isLiveData = telemetry.isVerifiedLive || liveTick.lastUpdatedMs > 0;

  const stationDisplayName =
    stationConnection.stationName.trim() ||
    telemetry.stationName.trim() ||
    'Unconfigured Station';

  const dashboardRain12HrIn =
    stormSummary.rainAccum12HrIn > 0 || stormSummary.windPoints.length > 0
      ? stormSummary.rainAccum12HrIn
      : telemetry.rainTodayIn;

  const activeWindDirDeg =
    liveTick.lastUpdatedMs > 0 ? liveTick.directionDeg : telemetry.windDirectionDeg;

  const estOpenSustainedMph = useMemo(
    () =>
      estimateOpenTerrainWind(
        telemetry.windAvg1mMph,
        telemetry.windGustMph,
        activeWindDirDeg,
        openTerrainTrim,
        siteCalibration,
        true
      ).estSustainedMph,
    [telemetry.windAvg1mMph, telemetry.windGustMph, activeWindDirDeg, openTerrainTrim, siteCalibration]
  );

  const resolvedElevationMeters =
    stationConnection.elevationMeters ?? siteCalibration.stationElevationMeters ?? null;

  const skyCover = useMemo(
    () =>
      estimateSkyCover({
        solarRadiationWm2: telemetry.solarRadiationWm2,
        timestampMs: telemetry.lastUpdatedMs || Date.now(),
        latitudeDeg: stationConnection.latitudeDeg,
        longitudeDeg: stationConnection.longitudeDeg,
        timezoneId: stationConnection.timezoneId,
        elevationMeters: resolvedElevationMeters,
      }),
    [
      telemetry.solarRadiationWm2,
      telemetry.lastUpdatedMs,
      stationConnection.latitudeDeg,
      stationConnection.longitudeDeg,
      stationConnection.timezoneId,
      resolvedElevationMeters,
    ]
  );

  const phaseAnalysis = useMemo(
    () =>
      classifyPrecipitationPhase({
        airTempF: telemetry.airTempF,
        wetBulbTempF: telemetry.wetBulbTempF,
        dewPointF: telemetry.dewPointF,
        deltaTF: telemetry.deltaTF,
        rainRateInHr: stormSummary.liveRainRateInHr,
        dewPointDelta1HrF: stormSummary.dewPointDelta1HrF,
        dewPointDelta3HrF: stormSummary.dewPointDelta3HrF,
        tempDeltaF: stormSummary.tempDeltaF,
        tempDelta3HrF: stormSummary.tempDelta3HrF,
        windowLabel: stormSummary.interval,
        solarRadiationWm2: telemetry.solarRadiationWm2,
        rainAccum12HrIn: dashboardRain12HrIn,
        rawAvgWindMph: telemetry.windAvg1mMph,
        est10mAvgWindMph: estOpenSustainedMph,
        peakGustMph: Math.max(
          telemetry.windGustMph,
          liveTick.gustMph,
          stormSummary.committedPeakGustMph
        ),
        isHapticPrecipOnsetActive: stormSummary.isHapticPrecipOnsetActive,
        isDewPointSpreadNarrowing: stormSummary.isDewPointSpreadNarrowing,
        isValleyColdPool: stormSummary.isValleyColdPool,
        isColdAirAdvection: stormSummary.isColdAirAdvection,
        squallLineActive: stormSummary.squallLine.active,
        frontalBoundary: stormSummary.frontalBoundary,
        windDirectionDeg: activeWindDirDeg,
        pressureDelta3HrInHg: stormSummary.pressureDelta3HrInHg,
        pressureDelta1HrInHg: stormSummary.pressureDelta1HrInHg,
        relativeHumidityPct: telemetry.relativeHumidityPct,
        skyCover,
        siteCalibration,
        upperAirData,
      }),
    [
      telemetry,
      liveTick.gustMph,
      activeWindDirDeg,
      estOpenSustainedMph,
      skyCover,
      stormSummary,
      dashboardRain12HrIn,
      siteCalibration,
      upperAirData,
    ]
  );

  // 10m vs Raw live dial calculations matching DashboardScreen.kt
  const dirDeg = Math.round(liveTick.directionDeg);
  const sustainedMult = isCompass10mMode
    ? compass10mSustainedMultiplier(dirDeg, openTerrainTrim, siteCalibration, true)
    : 1.0;
  const gustMult = isCompass10mMode
    ? compass10mGustMultiplier(dirDeg, openTerrainTrim, siteCalibration, true)
    : 1.0;

  const displaySpeedMph = Math.max(0, liveTick.speedMph) * sustainedMult;
  const displayAvgMph = Math.max(0, liveTick.avg1mMph) * sustainedMult;
  const displayLullMph = Math.max(0, liveTick.lullMph) * sustainedMult;
  const displayGustMph = isCompass10mMode
    ? Math.max(Math.max(0, liveTick.gustMph) * gustMult, displaySpeedMph, displayAvgMph)
    : liveTick.gustMph;

  const dialBeaufortText = isCompass10mMode
    ? `10m Open Est · ${beaufortDescriptionForMph(displaySpeedMph)}`
    : liveTick.beaufortDescription;

  const liveAlert10mGustMph = estimateOpenTerrainWind(
    liveTick.avg1mMph,
    liveTick.gustMph,
    liveTick.directionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  ).estPeakGustMph;
  const gustExceeded =
    alertsEnabled &&
    isLiveData &&
    (is10mAlertSource ? liveAlert10mGustMph : liveTick.gustMph) >= gustThresholdMph;

  const displaySamples = useMemo(() => {
    if (!isCompass10mMode) return recentSamples;
    return recentSamples.map((s) => {
      const sM = compass10mSustainedMultiplier(s.directionDeg, openTerrainTrim, siteCalibration, true);
      const gM = compass10mGustMultiplier(s.directionDeg, openTerrainTrim, siteCalibration, true);
      const sust = Math.max(0, s.sustainedMph) * sM;
      const gust = Math.max(Math.max(0, s.gustMph) * gM, sust);
      const lull = Math.min(Math.max(0, s.lullMph) * sM, sust);
      return { ...s, sustainedMph: sust, gustMph: gust, lullMph: lull };
    });
  }, [recentSamples, isCompass10mMode, openTerrainTrim, siteCalibration]);

  const isValleyColdPoolActive =
    phaseAnalysis.valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE;

  const taperedValleyFeelsLikeOffsetF = useMemo(
    () =>
      computeTaperedValleyFeelsLikeOffsetF({
        siteCalibration,
        solarRadiationWm2: telemetry.solarRadiationWm2,
        sustainedWindMph: telemetry.windAvg1mMph,
        isActiveHapticRain: stormSummary.isActiveHapticRain,
      }),
    [
      siteCalibration,
      telemetry.solarRadiationWm2,
      telemetry.windAvg1mMph,
      stormSummary.isActiveHapticRain,
    ]
  );

  const thermalIndex = useMemo(
    () =>
      calculateThermalComfortIndex({
        airTempF: telemetry.airTempF,
        windSpeedMph: telemetry.windAvg1mMph,
        relativeHumidityPct: telemetry.relativeHumidityPct,
        openTerrainWindMph: estOpenSustainedMph,
        solarRadiationWm2: telemetry.solarRadiationWm2,
        isValleyColdPool: isValleyColdPoolActive,
        valleyColdPoolOffsetF: taperedValleyFeelsLikeOffsetF,
        feelsLikeMode,
      }),
    [
      telemetry.airTempF,
      telemetry.windAvg1mMph,
      telemetry.relativeHumidityPct,
      telemetry.solarRadiationWm2,
      estOpenSustainedMph,
      isValleyColdPoolActive,
      taperedValleyFeelsLikeOffsetF,
      feelsLikeMode,
    ]
  );

  const airDensityKgM3 = useMemo(
    () =>
      calculateAirDensityKgM3(
        telemetry.airTempF,
        telemetry.relativeHumidityPct,
        telemetry.stationPressureMb
      ),
    [telemetry.airTempF, telemetry.relativeHumidityPct, telemetry.stationPressureMb]
  );

  const batteryHealth = useMemo(
    () => resolveBatteryHealthStatus(telemetry.batteryVolts, telemetry.solarRadiationWm2),
    [telemetry.batteryVolts, telemetry.solarRadiationWm2]
  );

  const effectivePeakGustMph = stormSummary.committedPeakGustMph;
  const effective10mPeakGustMph =
    stormSummary.peak10mGustTimestampMs != null
      ? stormSummary.peak10mGustMph
      : estimateOpenTerrainWind(
          stormSummary.avgWindMph,
          stormSummary.committedPeakGustMph,
          stormSummary.peakGustDirectionDeg,
          openTerrainTrim,
          siteCalibration,
          true
        ).estPeakGustMph;
  const gustTriggered =
    alertsEnabled &&
    stormSummary.windPoints.length > 0 &&
    (is10mAlertSource ? effective10mPeakGustMph : effectivePeakGustMph) >= gustThresholdMph;
  const lightningTriggered =
    alertsEnabled &&
    stormSummary.hasConfirmedLightning &&
    stormSummary.closestStrikeMi != null &&
    stormSummary.closestStrikeMi <= lightningAlertDistanceMi;

  const hasActiveStormAlert =
    isLiveData &&
    (gustTriggered ||
      lightningTriggered ||
      stormSummary.squallLine.active ||
      stormSummary.gustyConditions.lowLevelShearWatchActive ||
      phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN);

  const synopticPressure = useMemo(
    () =>
      resolveSynopticPressureRegime({
        pressureInHg: telemetry.pressureInHg,
        pressureDelta3HrInHg: stormSummary.pressureDelta3HrInHg,
        hasActiveStormAlert,
        approachingSystemActive: stormSummary.approachingSystem.active,
      }),
    [
      telemetry.pressureInHg,
      stormSummary.pressureDelta3HrInHg,
      hasActiveStormAlert,
      stormSummary.approachingSystem.active,
    ]
  );

  const thermalAccent =
    thermalIndex.mode === ThermalComfortMode.WIND_CHILL || thermalIndex.indexTempF < 40
      ? 'text-sky-500 dark:text-sky-400'
      : thermalIndex.mode === ThermalComfortMode.HEAT_INDEX || thermalIndex.indexTempF >= 85
      ? 'text-amber-500 dark:text-amber-400'
      : 'text-sky-600 dark:text-sky-400';

  const thermalTitle =
    thermalIndex.mode === ThermalComfortMode.WIND_CHILL
      ? 'Wind Chill Index'
      : thermalIndex.mode === ThermalComfortMode.HEAT_INDEX
      ? 'Heat Index'
      : 'Feels Like Index';

  const thermalFrac = Math.min(0.98, Math.max(0.02, thermalIndex.indexTempF / 105));
  const coldRegimeLabel =
    phaseAnalysis.coolingRegime === CoolingRegime.SATURATED_EVAPORATIVE
      ? 'Saturated / Evap. Cooling'
      : isFrontalPassageRegime(stormSummary.frontalBoundary.regime)
      ? stormSummary.frontalBoundary.label
      : isValleyColdPoolActive
      ? null
      : stormSummary.isColdAirAdvection
      ? 'Cold Air Advection'
      : phaseAnalysis.isActiveFog
      ? 'Active Fog'
      : null;

  void isPressureFallWatchActive;
  void onOpenStormCenter;

  const uLabel = windUnitLabel(windUnit);

  return (
    <div className="space-y-4">
      {/* Crisp Editorial Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Live Wind Telemetry
        </h1>
      </div>

      {/* Browser Live Stream & Alert Notifications Strip (Web replacement of 4x1 Widget Sync Pill) */}
      <div
        onClick={onToggleBrowserNotifications}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onToggleBrowserNotifications();
        }}
        className={`w-full rounded-[14px] border px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
          browserNotificationsEnabled
            ? 'bg-emerald-500/10 border-emerald-500/40'
            : 'bg-white dark:bg-[#111827] border-[#DCE3EE] dark:border-[#1E293B] hover:border-slate-400 dark:hover:border-slate-600'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {browserNotificationsEnabled ? (
            <Bell className="w-4 h-4 text-emerald-500 shrink-0" />
          ) : (
            <BellOff className="w-4 h-4 text-amber-500 shrink-0" />
          )}
          <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
            {browserNotificationsEnabled
              ? 'Browser Alert Notifications Active · Gust & Lightning alerts push immediately'
              : 'In-App Alerts Only · Click to enable optional Browser Push Notifications'}
          </span>
        </div>
        <span
          className={`text-[10.5px] font-mono font-bold whitespace-nowrap shrink-0 ${
            browserNotificationsEnabled
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-amber-600 dark:text-amber-400'
          }`}
        >
          {browserNotificationsEnabled ? 'PUSH ON' : 'IN-APP'}
        </span>
      </div>

      {/* Unconfigured or Stream Error Banner */}
      {(!isConfigured || streamStatus.kind === 'error') && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 dark:bg-rose-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <p className="text-xs text-rose-900 dark:text-rose-100">
              {streamStatus.kind === 'error'
                ? streamStatus.message
                : 'No Tempest station configured yet. Enter your WeatherFlow Personal Access Token in Settings to auto-discover your station and start 3-second rapid wind updates.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Settings
          </button>
        </div>
      )}

      {/* Responsive 2-Column Main Telemetry Grid (1.15fr / 0.85fr matching Android DashboardScreen.kt) */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-4 items-start">
        {/* LEFT COLUMN */}
        <div className="space-y-4">
          {/* Hero Wind Telemetry Card */}
          <div className="rounded-[22px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
            {/* Top Row: Station Name + Raw|10m + mph|kt */}
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[17px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {stationDisplayName}
              </h2>
              <div className="flex items-center gap-1.5 shrink-0">
                <CompassScalePillToggle
                  is10mMode={isCompass10mMode}
                  onSelect10mMode={onSelectCompass10mMode}
                />
                <UnitPillToggle selectedUnit={windUnit} onSelectUnit={onSelectUnit} />
              </div>
            </div>

            {/* Sub-Row: Live Stream 1s Clock + Trends link */}
            <div className="flex items-center justify-between gap-2 mt-1.5">
              <StreamStatusInline status={streamStatus} lastUpdatedMs={liveTick.lastUpdatedMs} />
              <button
                type="button"
                onClick={onOpenHistory}
                className="inline-flex items-center gap-0.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Trends
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <hr className="my-4 border-[#E6ECF5] dark:border-[#1E293B]" />

            {/* Centerpiece All-in-One Circular Compass Dial */}
            <AllInOneCompassDial
              windSpeedMph={displaySpeedMph}
              gustMph={displayGustMph}
              thresholdMph={gustThresholdMph}
              windDirectionDeg={liveTick.directionDeg}
              unit={windUnit}
              beaufortText={dialBeaufortText}
              compassArrowColor={compassArrowColor}
              is10mSubtitleAccent={isCompass10mMode}
              isLiveData={isLiveData}
            />

            <hr className="my-4 border-[#E6ECF5] dark:border-[#1E293B]" />

            {/* Quick Wind Metric Tiles: Peak Gust | Lull | 1m Avg */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-[14px] bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-2.5 py-2.5 text-center">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Peak Gust
                </div>
                <div className="mt-1 flex items-baseline justify-center gap-1">
                  <span
                    className={`text-xl font-mono-tabular font-bold ${
                      gustExceeded
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {isLiveData ? formatWindValue(displayGustMph, windUnit) : '--'}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">{uLabel}</span>
                </div>
                {isLiveData && (liveTick.peakGustTimestampMs || liveTick.lastUpdatedMs) > 0 && (
                  <div className="text-[9.5px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5 leading-tight truncate">
                    {formatNwsPeakStamp(
                      liveTick.peakGustDirectionDeg ?? liveTick.directionDeg,
                      liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs,
                      stationConnection.timezoneId
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-[14px] bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-2.5 py-2.5 text-center">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Lull
                </div>
                <div className="mt-1 flex items-baseline justify-center gap-1">
                  <span className="text-xl font-mono-tabular font-bold text-sky-600 dark:text-sky-400">
                    {isLiveData ? formatWindValue(displayLullMph, windUnit) : '--'}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">{uLabel}</span>
                </div>
              </div>

              <div className="rounded-[14px] bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-2.5 py-2.5 text-center">
                <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  1m Avg
                </div>
                <div className="mt-1 flex items-baseline justify-center gap-1">
                  <span className="text-xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
                    {isLiveData ? formatWindValue(displayAvgMph, windUnit) : '--'}
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">{uLabel}</span>
                </div>
              </div>
            </div>

            {/* Mini Recent Gust History Bar */}
            <div className="mt-4">
              <RecentGustHistoryBar
                samples={displaySamples}
                thresholdMph={gustThresholdMph}
                unit={windUnit}
              />
            </div>
          </div>

          {/* Open-Terrain 10m Wind Card */}
          <OpenTerrainWindCard
            liveTick={liveTick}
            rolling1hPeak={rolling1hPeak}
            unit={windUnit}
            openTerrainTrim={openTerrainTrim}
            thresholdMph={gustThresholdMph}
            alertsEnabled={alertsEnabled}
            siteCalibration={siteCalibration}
            isLiveData={isLiveData}
            timezoneId={stationConnection.timezoneId}
            onTrimChanged={onUpdateOpenTerrainTrim}
          />

          {/* 24h Gust & Wind Analytics Card */}
          <GustAnalyticsCard
            gustDistribution24h={gustDistribution24h}
            windDistribution24h={windDistribution24h}
            peak24hGustMph={peak24hGustMph}
            peak24hGustDirectionDeg={peak24hGustDirectionDeg}
            peak24hGustTimestampMs={peak24hGustTimestampMs}
            peak24hWindMph={peak24hWindMph}
            adjustedGustDistribution24h={adjustedGustDistribution24h}
            adjustedWindDistribution24h={adjustedWindDistribution24h}
            adjustedPeak24hGustMph={adjustedPeak24hGustMph}
            adjustedPeak24hGustDirectionDeg={adjustedPeak24hGustDirectionDeg}
            adjustedPeak24hGustTimestampMs={adjustedPeak24hGustTimestampMs}
            adjustedPeak24hWindMph={adjustedPeak24hWindMph}
            sampleCount24h={sampleCount24h}
            unit={windUnit}
            thresholdMph={gustThresholdMph}
            timezoneId={stationConnection.timezoneId}
          />

        </div>

        {/* RIGHT COLUMN: Station Conditions Section */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 px-0.5">
            Station Sensors &amp; Conditions
          </h3>

          {/* Dedicated Live Feels Like / Wind Chill Index Card */}
          <div className="rounded-[18px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {thermalIndex.mode === ThermalComfortMode.WIND_CHILL || thermalIndex.indexTempF < 40 ? (
                  <Snowflake className={`w-4 h-4 shrink-0 ${thermalAccent}`} />
                ) : (
                  <Thermometer className={`w-4 h-4 shrink-0 ${thermalAccent}`} />
                )}
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {thermalTitle}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
                {/* Microclimate | Pure NWS Segmented Toggle Pill */}
                <div
                  className="inline-flex p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]"
                  role="group"
                  aria-label="Feels Like calculation mode"
                >
                  <button
                    type="button"
                    onClick={() => onSelectFeelsLikeMode(FeelsLikeMode.MICROCLIMATE)}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      feelsLikeMode === FeelsLikeMode.MICROCLIMATE
                        ? 'bg-sky-500 text-slate-950 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Microclimate
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectFeelsLikeMode(FeelsLikeMode.PURE_NWS)}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      feelsLikeMode === FeelsLikeMode.PURE_NWS
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    Pure NWS
                  </button>
                </div>

                {isLiveData && phaseAnalysis.valleyColdPoolBadgeLabel && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap ${
                      phaseAnalysis.valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION
                        ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35'
                        : 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/35'
                    }`}
                  >
                    {phaseAnalysis.valleyColdPoolBadgeLabel}
                  </span>
                )}
                {isLiveData && phaseAnalysis.surfaceHazard !== SurfaceHazardRisk.NONE && (
                  <span
                    className={
                      phaseAnalysis.surfaceHazard === SurfaceHazardRisk.BLACK_ICE
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : 'text-sky-600 dark:text-sky-400 font-semibold'
                    }
                  >
                    {surfaceHazardCompactLabel(phaseAnalysis.surfaceHazard)} ·
                  </span>
                )}
                {isLiveData && coldRegimeLabel && (
                  <span className="text-sky-600 dark:text-sky-400 font-semibold">
                    {coldRegimeLabel} ·
                  </span>
                )}
                <span className={`font-semibold ${thermalAccent}`}>
                  {isLiveData ? thermalIndex.advisory : 'Standby'}
                </span>
              </div>
            </div>

            <div className="flex items-baseline gap-2.5 mt-2.5">
              <span className="text-3xl font-mono-tabular font-bold text-slate-900 dark:text-slate-50">
                {isLiveData ? `${thermalIndex.indexTempF.toFixed(1)}°F` : '--'}
              </span>
              <span className={`text-xs font-medium ${thermalAccent}`}>
                {isLiveData ? thermalIndex.effectLabel : 'Awaiting station'}
              </span>
            </div>

            {/* Thermal Spectrum Bar (0°F Cold -> 105°F Hot) */}
            <div className="relative mt-3.5 h-3 flex items-center">
              <div
                className="w-full h-1.5 rounded-full"
                style={{
                  background: 'linear-gradient(90deg, #38BDF8 0%, #10B981 42%, #F59E0B 74%, #EF4444 100%)',
                }}
              />
              {isLiveData && (
                <div
                  className="absolute w-3.5 h-3.5 rounded-full bg-slate-900 dark:bg-white border-2 border-sky-400 shadow-xs transition-all duration-500"
                  style={{ left: `calc(${thermalFrac * 100}% - 7px)` }}
                />
              )}
            </div>

            {/* 4-Column Live Input Telemetry Breakdown */}
            <div className="grid grid-cols-4 gap-1 mt-3 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
              <span>Air {isLiveData ? `${telemetry.airTempF.toFixed(1)}°F` : '--'}</span>
              <span>
                Wind{' '}
                {isLiveData
                  ? `${convertWindFromMph(thermalIndex.windSpeedMph, windUnit).toFixed(1)} ${uLabel}`
                  : '--'}
              </span>
              <span>RH {isLiveData ? `${telemetry.relativeHumidityPct}%` : '--'}</span>
              <span className="text-right">
                {isLiveData ? `${telemetry.solarRadiationWm2} W/m²` : '--'}
              </span>
            </div>
          </div>

          {/* 2x3 Sensor Grid */}
          <div className="grid grid-cols-2 gap-2.5">
            <SensorTile
              icon={<Thermometer className="w-3.5 h-3.5 text-sky-500" />}
              title="Temperature"
              value={isLiveData ? `${telemetry.airTempF.toFixed(1)}°F` : '--'}
              subtitle={isLiveData ? `Feels like ${Math.round(thermalIndex.indexTempF)}°F` : 'Air sensor'}
            />
            <SensorTile
              icon={<Gauge className="w-3.5 h-3.5 text-sky-500" />}
              title="Pressure"
              value={isLiveData ? `${telemetry.pressureInHg.toFixed(2)} inHg` : '--'}
              subtitle={
                isLiveData
                  ? `${synopticPressure.label ?? (telemetry.pressureTrend.charAt(0).toUpperCase() + telemetry.pressureTrend.slice(1))} • ${airDensityKgM3.toFixed(2)} kg/m³`
                  : 'Raw hardware (inHg)'
              }
            />
            <SensorTile
              icon={<Droplets className="w-3.5 h-3.5 text-sky-500" />}
              title="Humidity"
              value={isLiveData ? `${telemetry.relativeHumidityPct}%` : '--'}
              subtitle={isLiveData ? `Dew pt ${Math.round(telemetry.dewPointF)}°F` : 'Relative humidity'}
            />
            <SensorTile
              icon={<Sun className="w-3.5 h-3.5 text-amber-500" />}
              title="UV & Solar"
              value={isLiveData ? `UV ${telemetry.uvIndex.toFixed(1)} · ${skyCover.label}` : '--'}
              subtitle={isLiveData ? `${telemetry.solarRadiationWm2} W/m²` : 'Solar pyranometer'}
            />
            <SensorTile
              icon={<Droplets className="w-3.5 h-3.5 text-sky-500" />}
              title="Rain Today"
              value={isLiveData ? `${telemetry.rainTodayIn.toFixed(2)} in` : '--'}
              subtitle={
                !isLiveData
                  ? 'Tempest Haptic'
                  : stormSummary.liveRainRateInHr >= 0.01
                  ? `${stormSummary.liveRainRateInHr.toFixed(2)} in/hr · Haptic`
                  : stormSummary.isHapticPrecipOnsetActive
                  ? 'Rain Onset · Haptic'
                  : 'Tempest Haptic'
              }
              trailingBadge={
                isLiveData ? <PrecipitationTypePill phase={phaseAnalysis.activePhase} /> : undefined
              }
            />
            <SensorTile
              icon={<BatteryCharging className="w-3.5 h-3.5 text-emerald-500" />}
              title="Sensor Power"
              value={isLiveData && telemetry.batteryVolts > 0 ? `${telemetry.batteryVolts.toFixed(2)} V` : '--'}
              subtitle={isLiveData ? batteryHealthLabel(batteryHealth) : 'Solar capacitor'}
              subtitleClass={
                !isLiveData
                  ? undefined
                  : batteryHealth === BatteryHealthStatus.SOLAR_CHARGING
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : batteryHealth === BatteryHealthStatus.LOW_VOLTAGE
                  ? 'text-rose-600 dark:text-rose-400'
                  : undefined
              }
            />
          </div>

          {/* Gauge-Calibrated Rain Card directly below Rain Today */}
          <DashboardCalibratedRainCard
            rawRainTodayIn={telemetry.rainTodayIn}
            rawLiveRainRateInHr={stormSummary.liveRainRateInHr}
            todayCalibratedBaseIn={todayCalibratedRainBaseIn}
            rainCalibrationTrim={rainCalibrationTrim}
            isLiveData={isLiveData}
            onRainTrimChanged={onUpdateRainCalibrationTrim}
          />

          {/* Live Rolling Wind Rose Card (1h | 3h) directly below Gauge-Calibrated Rain */}
          <WindRoseCard
            points={dashboardRollingRosePoints}
            unit={windUnit}
            title="Live Rolling Wind Rose"
            windowSubtitle={
              dashboardRoseWindow === RollingWindWindow.ONE_HOUR
                ? 'Last 1 hour directional distribution'
                : 'Last 3 hours directional distribution'
            }
            metric={WindRoseMetric.SUSTAINED}
            isLoading={isStormLoading && dashboardRollingRosePoints.length === 0}
            liveTick={liveTick}
            headerTrailingContent={
              <div className="inline-flex p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]">
                {[RollingWindWindow.ONE_HOUR, RollingWindWindow.THREE_HOURS].map((win) => (
                  <button
                    key={win}
                    type="button"
                    onClick={() => onSelectRollingRoseWindow(win)}
                    className={`px-3 py-1 rounded-full text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                      dashboardRoseWindow === win
                        ? 'bg-sky-600 text-white dark:bg-sky-400 dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {win}
                  </button>
                ))}
              </div>
            }
          />
        </div>
      </div>

      {/* Station Information Footer Card (All blank/placeholder by default) */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          Station Information
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Real-time LIVE • 3s updates from Tempest rapid_wind &amp; 1-min obs_st
        </p>
        <hr className="my-3 border-[#E6ECF5] dark:border-[#1E293B]" />
        <div className="grid grid-cols-3 gap-4">
          <FooterMeta
            label="Station"
            value={
              stationConnection.stationId != null
                ? String(stationConnection.stationId)
                : STATION_UNCONFIGURED_PLACEHOLDER
            }
          />
          <FooterMeta
            label="Device"
            value={
              stationConnection.deviceId != null
                ? String(stationConnection.deviceId)
                : STATION_UNCONFIGURED_PLACEHOLDER
            }
          />
          <FooterMeta
            label="Sensor"
            value={stationConnection.sensorSerial || STATION_UNCONFIGURED_PLACEHOLDER}
          />
        </div>
      </div>
    </div>
  );
};

const SensorTile: React.FC<{
  icon: React.ReactNode;
  title: string;
  value: string;
  subtitle: string;
  subtitleClass?: string;
  trailingBadge?: React.ReactNode;
}> = ({ icon, title, value, subtitle, subtitleClass, trailingBadge }) => (
  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-3 sm:p-3.5 flex flex-col justify-between min-w-0">
    <div className="flex items-center justify-between gap-1.5 min-w-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="shrink-0">{icon}</span>
        <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 leading-snug">
          {title}
        </span>
      </div>
      {trailingBadge}
    </div>
    <div className="text-sm sm:text-[15px] font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-1.5 leading-snug break-words">
      {value}
    </div>
    <div
      className={`text-[11px] sm:text-xs leading-snug mt-0.5 break-words ${
        subtitleClass ?? 'text-slate-500 dark:text-slate-400'
      }`}
    >
      {subtitle}
    </div>
  </div>
);

const FooterMeta: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
      {label}
    </div>
    <div className="text-xs font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
      {value}
    </div>
  </div>
);
