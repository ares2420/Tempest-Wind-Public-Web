import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  CloudLightning,
  Droplets,
  Gauge,
  Minus,
  Plus,
  Snowflake,
  Thermometer,
  Wind,
} from 'lucide-react';
import {
  BoundaryLayerState,
  FrontalRegime,
  PrecipitationPhase,
  StormInterval,
  StormTelemetrySummary,
  SurfaceHazardRisk,
  SynopticPressureRegime,
  TempestPreferences,
  ValleyColdPoolStage,
  WindRoseMetric,
  WindTelemetry,
} from '../engine/types';
import { calibrateRainRate, estimateOpenTerrainWind } from '../engine/calibration';
import {
  analyzeLightningTrajectory,
  classifyPrecipitationPhase,
  estimateSkyCover,
  isFrontalPassageRegime,
  resolveSynopticPressureRegime,
  surfaceHazardCompactLabel,
} from '../engine/meteorology';
import {
  clamp,
  convertWindFromMph,
  convertWindToMph,
  formatNwsPeakStamp,
  formatWindValue,
  windUnitLabel,
} from '../engine/units';
import { LightningRadarChart, PressureDewPointChart, WindHistoryChart } from './TelemetryCharts';
import { WindRoseCard } from './WindRoseCard';

interface StormCenterScreenProps {
  preferences: TempestPreferences;
  telemetry: WindTelemetry;
  stormSummary: StormTelemetrySummary;
  isPressureFallWatchActive: boolean;
  isLoading?: boolean;
  onSelectInterval: (interval: StormInterval) => void;
  onToggleAlerts: (enabled: boolean) => void;
  onUpdateGustThreshold: (thresholdMph: number) => void;
  onOpenWindAlerts: () => void;
}

const INTERVALS: StormInterval[] = [
  StormInterval.ONE_HOUR,
  StormInterval.THREE_HOURS,
  StormInterval.SIX_HOURS,
  StormInterval.TWELVE_HOURS,
  StormInterval.TWENTY_FOUR_HOURS,
];

function formatWindowProfileLabel(interval: StormInterval): string {
  switch (interval) {
    case StormInterval.ONE_HOUR:
      return '1 HR profile';
    case StormInterval.THREE_HOURS:
      return '3 HR profile';
    case StormInterval.SIX_HOURS:
      return '6 HR profile';
    case StormInterval.TWELVE_HOURS:
      return '12 HR profile';
    case StormInterval.TWENTY_FOUR_HOURS:
      return '24 HR profile';
  }
}

function resolveCloudBasePill(cloudBaseFt: number | null): {
  label: string;
  toneClass: string;
} {
  if (cloudBaseFt == null) {
    return {
      label: 'Awaiting Data',
      toneClass:
        'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
    };
  }
  if (cloudBaseFt < 1000) {
    return {
      label: 'Fog / Near Surface',
      toneClass:
        'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35',
    };
  }
  if (cloudBaseFt < 3000) {
    return {
      label: 'Low Ceiling',
      toneClass:
        'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/35',
    };
  }
  if (cloudBaseFt < 6500) {
    return {
      label: 'Mid-Level Deck',
      toneClass:
        'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/35',
    };
  }
  return {
    label: 'Clear / High Base',
    toneClass:
      'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35',
  };
}

export const StormCenterScreen: React.FC<StormCenterScreenProps> = ({
  preferences,
  telemetry,
  stormSummary,
  isPressureFallWatchActive,
  isLoading = false,
  onSelectInterval,
  onToggleAlerts,
  onUpdateGustThreshold,
  onOpenWindAlerts,
}) => {
  const [isRadarExpanded, setIsRadarExpanded] = useState(false);

  const {
    windUnit,
    openTerrainTrim,
    rainCalibrationTrim,
    alertsEnabled,
    gustThresholdMph,
    lightningAlertDistanceMi,
    siteCalibration,
    stationConnection,
  } = preferences;

  const isConfigured = Boolean(
    preferences.personalAccessToken.trim() && stationConnection.deviceId
  );
  const isLive = telemetry.isVerifiedLive;
  const uLabel = windUnitLabel(windUnit);

  const lightningTrajectory = useMemo(
    () => analyzeLightningTrajectory(stormSummary.recentStrikes, lightningAlertDistanceMi),
    [stormSummary.recentStrikes, lightningAlertDistanceMi]
  );

  const trajectoryBadgeClass =
    lightningTrajectory.status === 'Overhead'
      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40'
      : lightningTrajectory.status === 'Approaching'
      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
      : lightningTrajectory.status === 'Departing'
      ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35'
      : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700';

  const recentStrikesDesc = useMemo(
    () => [...stormSummary.recentStrikes].sort((a, b) => b.timestampMs - a.timestampMs),
    [stormSummary.recentStrikes]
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

  const estLive10mAvgMph = useMemo(
    () =>
      estimateOpenTerrainWind(
        telemetry.windAvg1mMph,
        telemetry.windGustMph,
        telemetry.windDirectionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      ).estSustainedMph,
    [
      telemetry.windAvg1mMph,
      telemetry.windGustMph,
      telemetry.windDirectionDeg,
      openTerrainTrim,
      siteCalibration,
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
        rainAccum12HrIn: stormSummary.rainAccum12HrIn,
        rawAvgWindMph: telemetry.windAvg1mMph,
        est10mAvgWindMph: estLive10mAvgMph,
        isHapticPrecipOnsetActive: stormSummary.isHapticPrecipOnsetActive,
        isDewPointSpreadNarrowing: stormSummary.isDewPointSpreadNarrowing,
        isValleyColdPool: stormSummary.isValleyColdPool,
        isColdAirAdvection: stormSummary.isColdAirAdvection,
        frontalBoundary: stormSummary.frontalBoundary,
        windDirectionDeg: telemetry.windDirectionDeg,
        pressureDelta3HrInHg: stormSummary.pressureDelta3HrInHg,
        pressureDelta1HrInHg: stormSummary.pressureDelta1HrInHg,
        skyCover,
        siteCalibration,
      }),
    [telemetry, stormSummary, estLive10mAvgMph, skyCover, siteCalibration]
  );

  const gustTriggered =
    alertsEnabled &&
    stormSummary.windPoints.length > 0 &&
    stormSummary.committedPeakGustMph >= gustThresholdMph;
  const lightningTriggered =
    alertsEnabled &&
    stormSummary.hasConfirmedLightning &&
    stormSummary.closestStrikeMi != null &&
    stormSummary.closestStrikeMi <= lightningAlertDistanceMi;

  const hasActiveStormAlert =
    isLive &&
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

  const estStormPeak = estimateOpenTerrainWind(
    stormSummary.avgWindMph,
    stormSummary.committedPeakGustMph,
    stormSummary.peakGustDirectionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  );
  const stormPeak10mMph =
    stormSummary.peak10mGustTimestampMs != null
      ? stormSummary.peak10mGustMph
      : estStormPeak.estPeakGustMph;
  const stormPeak10mDirDeg =
    stormSummary.peak10mGustTimestampMs != null
      ? stormSummary.peak10mGustDirectionDeg
      : stormSummary.peakGustDirectionDeg;
  const stormPeak10mTsMs =
    stormSummary.peak10mGustTimestampMs ?? stormSummary.peakGustTimestampMs;

  // Calibrated Rain (Gauge Est.) calculations
  const rawRateInHr = stormSummary.liveRainRateInHr;
  const estRateInHr = calibrateRainRate(rawRateInHr, rainCalibrationTrim);
  const rawAccumIn = stormSummary.rainAccumIn;
  const calibratedRainIn = stormSummary.calibratedRainAccumBaseIn * rainCalibrationTrim;
  const accumDeltaIn = calibratedRainIn - rawAccumIn;

  // Potential phase & status pill from unified meteorology engine
  const isDry = phaseAnalysis.activePhase === PrecipitationPhase.DRY;
  const phaseStatusPillText = !isLive
    ? 'Awaiting Sensor'
    : isDry
    ? `Dry • Potential: ${phaseAnalysis.potentialPhaseLabel}`
    : `Active • ${phaseAnalysis.label}`;

  const phaseStatusPillClass = !isLive
    ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
    : phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN ||
      phaseAnalysis.isFreezingPotential
    ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35'
    : phaseAnalysis.isWintryPotential
    ? 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/35'
    : isDry
    ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/35'
    : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35';

  const boundaryLayerPillClass = !isLive
    ? 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
    : phaseAnalysis.boundaryLayerState === BoundaryLayerState.SATURATED_FOG_LAYER
    ? 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/35'
    : phaseAnalysis.boundaryLayerState === BoundaryLayerState.SURFACE_COLD_POOL_INVERSION
    ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/35'
    : phaseAnalysis.boundaryLayerState === BoundaryLayerState.CAPPED_STABLE_LAYER
    ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35'
    : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/35';

  const cloudBasePill = resolveCloudBasePill(isLive ? phaseAnalysis.cloudBaseFt : null);

  const phaseTransitionNarrative = isLive
    ? phaseAnalysis.transitionForecast
    : 'Connect your Tempest station to compute real-time wet-bulb evaporative cooling, freezing transition risk, 4-state boundary layer, frontal shifts, and Valley Cold Pool monitoring.';

  const isPhaseWarningTone =
    isLive &&
    (phaseAnalysis.isFreezingPotential ||
      phaseAnalysis.isWintryPotential ||
      phaseAnalysis.surfaceHazard !== SurfaceHazardRisk.NONE ||
      phaseAnalysis.isActiveFog ||
      phaseAnalysis.valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE);

  const frontal = stormSummary.frontalBoundary;
  const frontalBadgeClass =
    frontal.regime === FrontalRegime.COLD_FRONT || frontal.regime === FrontalRegime.OCCLUDED_FRONT
      ? 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/35'
      : frontal.regime === FrontalRegime.WARM_FRONT ||
        frontal.regime === FrontalRegime.DRY_FRONT ||
        frontal.regime === FrontalRegime.STATIONARY_BOUNDARY ||
        frontal.regime === FrontalRegime.FRONTAL_PASSAGE
      ? 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/35'
      : frontal.regime === FrontalRegime.APPROACHING_SYSTEM
      ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/35'
      : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700';

  void isConfigured;

  // Stepper handler adjusting Peak Gust threshold cleanly in active unit
  const stepGustThreshold = (deltaDisplayUnit: number) => {
    const currentDisplay = Math.round(convertWindFromMph(gustThresholdMph, windUnit));
    const nextDisplay = currentDisplay + deltaDisplayUnit;
    const nextMph = clamp(Math.round(convertWindToMph(nextDisplay, windUnit)), 5, 60);
    onUpdateGustThreshold(nextMph);
  };

  return (
    <div className="space-y-4">
      {/* Header & Storm Window Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Storm Center
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Barometric fall watch, winter precipitation phase engine, lightning radar &amp; event totals
          </p>
        </div>

        <div className="inline-flex p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]">
          {INTERVALS.map((iv) => (
            <button
              key={iv}
              type="button"
              onClick={() => onSelectInterval(iv)}
              className={`px-3 py-1 rounded-full text-xs font-mono font-bold transition-colors cursor-pointer ${
                stormSummary.interval === iv
                  ? 'bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {iv}
            </button>
          ))}
        </div>
      </div>

      {/* 1. Dedicated Calibrated Rain (Gauge Est.) Card */}
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-sky-500/12 border border-sky-500/25 flex items-center justify-center shrink-0">
              <Droplets className="w-4 h-4 text-sky-500" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Calibrated Rain (Gauge Est.)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Raw haptic obs_st[12] register scaled by manual gauge calibration
              </p>
            </div>
          </div>

          <span className="px-2.5 py-1 rounded-full text-[11px] font-mono-tabular font-bold bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-500/30">
            Trim {rainCalibrationTrim.toFixed(2)}x
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 mt-4">
          <div className="rounded-2xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] p-3.5 sm:p-4">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Est. Rate
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl sm:text-3xl font-mono-tabular font-bold text-sky-600 dark:text-sky-400">
                {isLive || stormSummary.observations.length > 0 ? estRateInHr.toFixed(2) : '--'}
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">in/hr</span>
            </div>
          </div>

          <div className="rounded-2xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] p-3.5 sm:p-4">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Est. {stormSummary.interval} Accum
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl sm:text-3xl font-mono-tabular font-bold text-emerald-600 dark:text-emerald-400">
                {isLive || stormSummary.observations.length > 0 ? calibratedRainIn.toFixed(2) : '--'}
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">in</span>
            </div>
          </div>
        </div>

        <div className="mt-3 pt-2.5 border-t border-[#E6ECF5] dark:border-[#1E293B] flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
          <span>
            {isLive || stormSummary.observations.length > 0
              ? `Raw: ${rawRateInHr.toFixed(2)} in/hr • ${rawAccumIn.toFixed(2)} in (${accumDeltaIn >= 0 ? '+' : ''}${accumDeltaIn.toFixed(2)} in)`
              : 'Raw: -- in/hr • -- in'}
          </span>
          <span className="text-[11px]">
            12h Raw: {isLive || stormSummary.observations.length > 0 ? `${stormSummary.rainAccum12HrIn.toFixed(2)} in` : '--'}
          </span>
        </div>
      </div>

      {/* 2. Upgraded Precipitation Type & Phase Analysis Card */}
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-500/12 border border-sky-500/25 flex items-center justify-center shrink-0 mt-0.5">
              {phaseAnalysis.isWintryPotential ? (
                <Snowflake className="w-4 h-4 text-sky-500" />
              ) : (
                <Thermometer className="w-4 h-4 text-sky-500" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Precipitation Type &amp; Phase Analysis
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${phaseStatusPillClass}`}
                >
                  {phaseStatusPillText}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isLive
                  ? phaseAnalysis.rationale
                  : 'Connect your Tempest station in Settings to view live precipitation phase analysis.'}
              </p>
            </div>
          </div>

          <span className="text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
            {formatWindowProfileLabel(stormSummary.interval)}
          </span>
        </div>

        {/* 4-Column Metric Row: AIR TEMP | WET BULB | DEW POINT | COOLING ΔT */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <MiniMetric
            label="AIR TEMP"
            value={isLive ? `${telemetry.airTempF.toFixed(1)}°F` : '--'}
          />
          <MiniMetric
            label="WET BULB"
            value={isLive ? `${telemetry.wetBulbTempF.toFixed(1)}°F` : '--'}
            accent={
              isLive && telemetry.wetBulbTempF <= 33.5
                ? 'text-sky-600 dark:text-sky-400'
                : undefined
            }
          />
          <MiniMetric
            label="DEW POINT"
            value={isLive ? `${telemetry.dewPointF.toFixed(1)}°F` : '--'}
          />
          <MiniMetric
            label="COOLING ΔT"
            value={isLive ? `${telemetry.deltaTF.toFixed(1)}°F` : '--'}
            accent="text-indigo-600 dark:text-indigo-400"
          />
        </div>

        {/* Cloud Base & Dew Point Spread Row */}
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="text-slate-500 dark:text-slate-400 font-medium">Cloud Base:</span>
            <span className="font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
              {isLive && phaseAnalysis.cloudBaseFt != null
                ? `Est. ${Math.max(0, phaseAnalysis.cloudBaseFt).toLocaleString()} ft`
                : '--'}
            </span>
            <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
              {isLive
                ? `· Spread ${phaseAnalysis.dewPointSpreadF.toFixed(1)}°F · ${skyCover.label}`
                : '· Spread --'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {isLive && (
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap ${boundaryLayerPillClass}`}
              >
                {phaseAnalysis.boundaryLayerLabel}
              </span>
            )}
            {isLive && phaseAnalysis.valleyColdPoolBadgeLabel && (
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
            {isLive && phaseAnalysis.isActiveFog && (
              <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold border bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/35 whitespace-nowrap">
                🌫️ Active Fog
              </span>
            )}
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${cloudBasePill.toneClass}`}
            >
              {cloudBasePill.label}
            </span>
          </div>
        </div>

        {/* Bordered PHASE SHIFT & TRANSITION FORECAST Callout Box */}
        <div
          className={`rounded-xl border p-3.5 ${
            isPhaseWarningTone
              ? 'border-amber-500/40 bg-amber-500/8 dark:bg-amber-950/25'
              : 'border-sky-500/30 bg-sky-500/6 dark:bg-sky-950/20'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <span
              className={`text-[10.5px] font-mono font-bold uppercase tracking-wider ${
                isPhaseWarningTone
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-sky-700 dark:text-sky-300'
              }`}
            >
              PHASE SHIFT &amp; TRANSITION FORECAST
            </span>
            <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
              {isLive ? phaseAnalysis.boundaryLayerLabel : 'Standby'} · Surface:{' '}
              {!isLive
                ? '--'
                : phaseAnalysis.surfaceHazard === SurfaceHazardRisk.NONE
                ? phaseAnalysis.isActiveFog
                  ? 'Active Fog'
                  : 'Clear'
                : surfaceHazardCompactLabel(phaseAnalysis.surfaceHazard)}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
            {phaseTransitionNarrative}
          </p>
        </div>
      </div>

      {/* 3. Active Storm Alert Quick-Control Card */}
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                gustTriggered || lightningTriggered
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-500'
                  : alertsEnabled
                  ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-500'
                  : 'bg-slate-500/10 border-slate-300 dark:border-slate-700 text-slate-400'
              }`}
            >
              {alertsEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Active Storm Alert
                </h3>
                <span
                  className={`text-[10.5px] font-mono font-bold ${
                    gustTriggered || lightningTriggered
                      ? 'text-rose-600 dark:text-rose-400'
                      : alertsEnabled
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-400'
                  }`}
                >
                  {gustTriggered || lightningTriggered
                    ? 'TRIGGERED'
                    : alertsEnabled
                    ? 'ARMED'
                    : 'DISARMED'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Synced with{' '}
                <button
                  type="button"
                  onClick={onOpenWindAlerts}
                  className="text-sky-600 dark:text-sky-400 hover:underline font-medium cursor-pointer"
                >
                  Wind Alerts tab
                </button>{' '}
                · Lightning ≤ {lightningAlertDistanceMi.toFixed(0)} mi
              </p>
            </div>
          </div>

          {/* On/Off Toggle Switch */}
          <button
            type="button"
            role="switch"
            aria-checked={alertsEnabled}
            aria-label="Toggle Active Storm Alert"
            onClick={() => onToggleAlerts(!alertsEnabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
              alertsEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                alertsEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Inline Peak Gust Alert Stepper (- / XX mph / +) */}
        <div className="mt-3.5 pt-3.5 border-t border-[#E6ECF5] dark:border-[#1E293B] flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Peak Gust Alert
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Triggers in-app banner &amp; push alert on live gust threshold
            </div>
          </div>

          <div className="inline-flex items-center gap-1 rounded-full bg-[#EEF2F7] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] p-1">
            <button
              type="button"
              onClick={() => stepGustThreshold(-1)}
              disabled={gustThresholdMph <= 5}
              aria-label="Decrease peak gust alert threshold"
              className="w-7 h-7 rounded-full flex items-center justify-center bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="min-w-[74px] text-center font-mono-tabular text-xs font-bold text-slate-900 dark:text-slate-100 px-2">
              {formatWindValue(gustThresholdMph, windUnit, 0)} {uLabel}
            </span>
            <button
              type="button"
              onClick={() => stepGustThreshold(1)}
              disabled={gustThresholdMph >= 60}
              aria-label="Increase peak gust alert threshold"
              className="w-7 h-7 rounded-full flex items-center justify-center bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Barometer & Storm Totals + Lightning Strike Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Barometric Pressure & Storm Wind Totals */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-indigo-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Barometer &amp; Storm Wind Totals
                </h3>
              </div>
              <span
                className={`font-mono text-xs font-semibold ${
                  isLive && (isPressureFallWatchActive || stormSummary.approachingSystem.active)
                    ? 'text-amber-600 dark:text-amber-400'
                    : isLive && synopticPressure.regime === SynopticPressureRegime.HIGH_PRESSURE_RIDGE
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : isLive && synopticPressure.regime === SynopticPressureRegime.BROAD_LOW_TROUGH
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {!isLive
                  ? '--'
                  : stormSummary.approachingSystem.active
                  ? 'Approaching System'
                  : isPressureFallWatchActive
                  ? 'Fall Watch'
                  : synopticPressure.label ?? telemetry.pressureTrend}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 mt-4">
              <MiniMetric
                label="Barometric Pressure"
                value={isLive ? `${telemetry.pressureInHg.toFixed(2)} inHg` : '--'}
              />
              <MiniMetric
                label="3h / 1h Pressure Δ"
                value={
                  stormSummary.observations.length > 0
                    ? `${stormSummary.pressureDelta3HrInHg >= 0 ? '+' : ''}${stormSummary.pressureDelta3HrInHg.toFixed(2)} / ${stormSummary.pressureDelta1HrInHg >= 0 ? '+' : ''}${stormSummary.pressureDelta1HrInHg.toFixed(2)} inHg`
                    : '--'
                }
                accent={
                  stormSummary.observations.length > 0 &&
                  (stormSummary.approachingSystem.active || stormSummary.pressureDelta3HrInHg <= -0.06)
                    ? 'text-amber-600 dark:text-amber-400'
                    : undefined
                }
              />
              <MiniMetric
                label={`Peak Gust (${stormSummary.interval})`}
                value={
                  stormSummary.windPoints.length > 0
                    ? `${formatWindValue(stormSummary.committedPeakGustMph, windUnit)} ${uLabel}`
                    : '--'
                }
                sub={
                  stormSummary.windPoints.length > 0
                    ? formatNwsPeakStamp(
                        stormSummary.peakGustDirectionDeg,
                        stormSummary.peakGustTimestampMs,
                        stationConnection.timezoneId
                      )
                    : undefined
                }
                accent="text-amber-600 dark:text-amber-400"
              />
              <MiniMetric
                label="10m Est Peak"
                value={
                  stormSummary.windPoints.length > 0
                    ? `${formatWindValue(stormPeak10mMph, windUnit)} ${uLabel}`
                    : '--'
                }
                sub={
                  stormSummary.windPoints.length > 0
                    ? formatNwsPeakStamp(
                        stormPeak10mDirDeg,
                        stormPeak10mTsMs,
                        stationConnection.timezoneId
                      )
                    : undefined
                }
                accent="text-sky-600 dark:text-sky-400"
              />
            </div>

            {/* Wind Shift, 6-Type Frontal Boundary & Squall Line Detector Readout */}
            <div className="mt-3 rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Wind Shift &amp; Frontal Detector ({stormSummary.interval})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {stormSummary.squallLine.active && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40">
                      Squall Line / Gust Front
                    </span>
                  )}
                  {stormSummary.gustyConditions.lowLevelShearWatchActive ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40">
                      Low-Level Shear Watch
                    </span>
                  ) : stormSummary.gustyConditions.active ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40">
                      Gusty {stormSummary.gustyConditions.gustFactor.toFixed(1)}×
                    </span>
                  ) : null}
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap ${
                      stormSummary.observations.length > 0
                        ? frontalBadgeClass
                        : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {stormSummary.observations.length > 0 ? frontal.label : '--'}
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-tabular text-slate-600 dark:text-slate-300">
                <span>
                  Shift:{' '}
                  {stormSummary.observations.length === 0
                    ? '--'
                    : frontal.windShiftType === 'steady'
                    ? `Steady (${frontal.toCardinal})`
                    : `${frontal.windShiftType === 'veering' ? 'Veering' : 'Backing'} ${Math.abs(frontal.windShiftDeg)}° (${frontal.fromCardinal}→${frontal.toCardinal})`}
                </span>
                <span>
                  ΔTd:{' '}
                  {stormSummary.observations.length === 0
                    ? '--'
                    : `${frontal.dewPointDeltaF >= 0 ? '+' : ''}${frontal.dewPointDeltaF.toFixed(1)}°F`}
                </span>
                <span>
                  GF:{' '}
                  {stormSummary.observations.length === 0
                    ? '--'
                    : `${stormSummary.gustyConditions.gustFactor.toFixed(1)}×`}
                </span>
                <span>
                  Rate:{' '}
                  {stormSummary.observations.length === 0
                    ? '--'
                    : `${frontal.pressureRateInHgHr >= 0 ? '+' : ''}${frontal.pressureRateInHgHr.toFixed(3)} inHg/hr`}
                </span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                {stormSummary.observations.length === 0
                  ? 'Connect your Tempest station to monitor air-mass shifts, squall lines, and barometric frontal passages.'
                  : stormSummary.squallLine.active
                  ? stormSummary.squallLine.summary
                  : isFrontalPassageRegime(frontal.regime)
                  ? frontal.summary
                  : stormSummary.approachingSystem.active
                  ? stormSummary.approachingSystem.summary
                  : frontal.summary}
              </p>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[#E6ECF5] dark:border-[#1E293B] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Wind className="w-3.5 h-3.5 text-slate-400" />
              Mean Wind: {stormSummary.windPoints.length > 0 ? `${formatWindValue(stormSummary.avgWindMph, windUnit)} ${uLabel}` : '--'}
            </span>
            <span className="font-mono-tabular">
              Temp Δ ({stormSummary.interval}):{' '}
              {stormSummary.observations.length > 0
                ? `${stormSummary.tempDeltaF >= 0 ? '+' : ''}${stormSummary.tempDeltaF.toFixed(1)}°F`
                : '--'}
            </span>
          </div>
        </div>

        {/* Lightning Radar & Log (Expandable + / − Pill) */}
        <div
          className={`rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 transition-all duration-300 ${
            isRadarExpanded ? 'lg:col-span-2 ring-1 ring-amber-500/25 shadow-sm' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <CloudLightning className="w-4 h-4 text-amber-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Lightning Strike Radar
              </h3>
              {isRadarExpanded && (
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap ${trajectoryBadgeClass}`}
                >
                  {lightningTrajectory.status}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular text-xs font-semibold text-slate-600 dark:text-slate-300">
                {isLive || stormSummary.observations.length > 0
                  ? `${stormSummary.lightningStrikeCount} strikes`
                  : '--'}
              </span>
              <button
                type="button"
                onClick={() => setIsRadarExpanded((prev) => !prev)}
                aria-expanded={isRadarExpanded}
                aria-label={
                  isRadarExpanded
                    ? 'Collapse Lightning Strike Radar'
                    : 'Expand Lightning Strike Radar'
                }
                title={
                  isRadarExpanded
                    ? 'Collapse radar to standard size'
                    : 'Expand radar for range rings, trajectory & strike log'
                }
                className={`inline-flex items-center justify-center min-w-[30px] h-7 px-2.5 rounded-full text-sm font-mono font-bold border transition-colors cursor-pointer ${
                  isRadarExpanded
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-400 dark:text-slate-950 dark:border-sky-400 hover:opacity-90'
                    : 'bg-[#EEF2F7] dark:bg-[#1A2234] border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-600 dark:hover:text-sky-400'
                }`}
              >
                {isRadarExpanded ? '−' : '+'}
              </button>
            </div>
          </div>

          {!isRadarExpanded ? (
            <>
              <LightningRadarChart
                strikes={stormSummary.recentStrikes}
                alertDistanceMi={lightningAlertDistanceMi}
                closestStrikeMi={stormSummary.closestStrikeMi}
                isExpanded={false}
              />

              <div className="mt-3 pt-3 border-t border-[#E6ECF5] dark:border-[#1E293B] flex items-center justify-between text-xs font-mono-tabular">
                <span className="text-slate-500 dark:text-slate-400">Closest Confirmed</span>
                <span
                  className={
                    lightningTriggered
                      ? 'font-bold text-rose-600 dark:text-rose-400'
                      : 'font-semibold text-slate-900 dark:text-slate-100'
                  }
                >
                  {!(isLive || stormSummary.observations.length > 0)
                    ? '--'
                    : stormSummary.closestStrikeMi != null
                    ? `${stormSummary.closestStrikeMi.toFixed(1)} mi`
                    : 'None in window'}
                </span>
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(320px,420px)_1fr] gap-6 items-start mt-2">
              <div className="flex flex-col items-center justify-center rounded-2xl bg-[#F4F6FA]/70 dark:bg-[#0B0F17]/60 border border-[#E6ECF5] dark:border-[#1E293B] p-4">
                <LightningRadarChart
                  strikes={stormSummary.recentStrikes}
                  alertDistanceMi={lightningAlertDistanceMi}
                  closestStrikeMi={stormSummary.closestStrikeMi}
                  isExpanded
                />
              </div>

              <div className="space-y-4 min-w-0">
                {/* Trajectory & Range Summary */}
                <div className="rounded-2xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Strike Trajectory ({stormSummary.interval})
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                        {lightningTrajectory.detail}
                      </p>
                    </div>
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-semibold border whitespace-nowrap ${trajectoryBadgeClass}`}
                    >
                      {lightningTrajectory.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <MiniMetric
                      label="Closest"
                      value={
                        stormSummary.closestStrikeMi != null
                          ? `${stormSummary.closestStrikeMi.toFixed(1)} mi`
                          : 'None'
                      }
                      accent={
                        lightningTriggered
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    />
                    <MiniMetric
                      label="Window Strikes"
                      value={String(stormSummary.lightningStrikeCount)}
                    />
                    <MiniMetric
                      label="Alert Ring"
                      value={`${lightningAlertDistanceMi.toFixed(0)} mi`}
                      accent="text-rose-600 dark:text-rose-400"
                    />
                  </div>
                </div>

                {/* Recent Strike Log Table */}
                <div className="rounded-2xl border border-[#E6ECF5] dark:border-[#1E293B] overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-[#F4F6FA] dark:bg-[#0B0F17]/80 border-b border-[#E6ECF5] dark:border-[#1E293B] flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                      Recent Strike Log ({stormSummary.interval})
                    </span>
                    <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                      {recentStrikesDesc.length} recorded{' '}
                      {recentStrikesDesc.length === 1 ? 'event' : 'events'}
                    </span>
                  </div>

                  {recentStrikesDesc.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-[#111827]">
                      No confirmed lightning strikes logged in the {stormSummary.interval} window.
                    </div>
                  ) : (
                    <div className="max-h-[260px] overflow-y-auto bg-white dark:bg-[#111827]">
                      <table className="w-full text-left border-collapse text-xs font-mono-tabular">
                        <thead className="sticky top-0 bg-[#F8FAFC] dark:bg-[#0F172A] border-b border-[#E6ECF5] dark:border-[#1E293B] text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          <tr>
                            <th className="py-2 px-3.5 font-semibold">Timestamp</th>
                            <th className="py-2 px-3 font-semibold text-right">Distance</th>
                            <th className="py-2 px-3.5 font-semibold text-right">Energy</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E6ECF5] dark:divide-[#1E293B]">
                          {recentStrikesDesc.map((strike, idx) => {
                            const insideAlert = strike.distanceMi <= lightningAlertDistanceMi;
                            return (
                              <tr
                                key={`${strike.timestampMs}_${idx}`}
                                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                              >
                                <td className="py-2 px-3.5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                  <span className="inline-flex items-center gap-2">
                                    <span
                                      className={`w-2 h-2 rounded-full shrink-0 ${
                                        insideAlert ? 'bg-rose-500' : 'bg-amber-500'
                                      }`}
                                    />
                                    {new Date(strike.timestampMs).toLocaleString([], {
                                      month: 'short',
                                      day: 'numeric',
                                      hour: 'numeric',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    })}
                                  </span>
                                </td>
                                <td
                                  className={`py-2 px-3 text-right font-semibold whitespace-nowrap ${
                                    insideAlert
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-slate-800 dark:text-slate-200'
                                  }`}
                                >
                                  {strike.distanceMi.toFixed(1)} mi
                                </td>
                                <td className="py-2 px-3.5 text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {strike.energy > 0 ? strike.energy.toLocaleString() : 'obs_st'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Storm Window Wind & Pressure Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <WindHistoryChart
          points={stormSummary.windPoints}
          unit={windUnit}
          thresholdMph={gustThresholdMph}
          title={`Storm Wind Trace (${stormSummary.interval})`}
          isLoading={isLoading}
        />
        <PressureDewPointChart
          points={stormSummary.windPoints}
          title={`Barometric Pressure & Dew Point (${stormSummary.interval})`}
          isLoading={isLoading}
        />
      </div>

      {/* Storm Window Wind Rose */}
      <WindRoseCard
        points={stormSummary.windPoints}
        unit={windUnit}
        title={`Storm Sector Wind Rose (${stormSummary.interval})`}
        windowSubtitle="Committed storm gusts & inflow bearing distribution"
        metric={WindRoseMetric.GUST}
      />
    </div>
  );
};

const MiniMetric: React.FC<{ label: string; value: string; sub?: string; accent?: string }> = ({
  label,
  value,
  sub,
  accent,
}) => (
  <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-2.5 sm:p-3 min-w-0">
    <div className="text-[10px] sm:text-[11px] leading-snug text-slate-500 dark:text-slate-400 uppercase tracking-wider break-words">
      {label}
    </div>
    <div
      className={`text-xs sm:text-sm leading-snug font-mono-tabular font-bold mt-0.5 break-words ${
        accent ?? 'text-slate-900 dark:text-slate-100'
      }`}
    >
      {value}
    </div>
    {sub && (
      <div className="text-[10.5px] leading-snug font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5 break-words">
        {sub}
      </div>
    )}
  </div>
);
