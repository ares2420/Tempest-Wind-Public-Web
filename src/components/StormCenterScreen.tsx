import React, { useMemo } from 'react';
import { CloudLightning, CloudRain, Gauge, Snowflake, Wind } from 'lucide-react';
import {
  StormInterval,
  StormTelemetrySummary,
  SurfaceHazardRisk,
  TempestPreferences,
  WindRoseMetric,
  WindTelemetry,
} from '../engine/types';
import { estimateOpenTerrainWind } from '../engine/calibration';
import {
  classifyPrecipitationPhase,
  estimateSkyCover,
  surfaceHazardCompactLabel,
} from '../engine/meteorology';
import { degreesToCardinal, formatWindValue, windUnitLabel } from '../engine/units';
import { StormConditionStatusBanner } from './StormConditionStatusBanner';
import { LightningRadarChart, PressureDewPointChart, WindHistoryChart } from './TelemetryCharts';
import { WindRoseCard } from './WindRoseCard';

interface StormCenterScreenProps {
  preferences: TempestPreferences;
  telemetry: WindTelemetry;
  stormSummary: StormTelemetrySummary;
  isPressureFallWatchActive: boolean;
  onSelectInterval: (interval: StormInterval) => void;
}

const INTERVALS: StormInterval[] = [
  StormInterval.ONE_HOUR,
  StormInterval.THREE_HOURS,
  StormInterval.SIX_HOURS,
  StormInterval.TWELVE_HOURS,
  StormInterval.TWENTY_FOUR_HOURS,
];

export const StormCenterScreen: React.FC<StormCenterScreenProps> = ({
  preferences,
  telemetry,
  stormSummary,
  isPressureFallWatchActive,
  onSelectInterval,
}) => {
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
    preferences.personalAccessToken.trim() && stationConnection.stationId && stationConnection.deviceId
  );
  const uLabel = windUnitLabel(windUnit);

  const phaseAnalysis = useMemo(
    () =>
      classifyPrecipitationPhase({
        airTempF: telemetry.airTempF,
        wetBulbTempF: telemetry.wetBulbTempF,
        dewPointF: telemetry.dewPointF,
        deltaTF: telemetry.deltaTF,
        rainRateInHr: stormSummary.liveRainRateInHr,
        dewPointDelta1HrF: stormSummary.dewPointDelta1HrF,
        tempDeltaF: stormSummary.tempDeltaF,
        windowLabel: stormSummary.interval,
        solarRadiationWm2: telemetry.solarRadiationWm2,
        rainAccum12HrIn: stormSummary.rainAccum12HrIn,
        rawAvgWindMph: telemetry.windAvg1mMph,
        isHapticPrecipOnsetActive: stormSummary.isHapticPrecipOnsetActive,
        isDewPointSpreadNarrowing: stormSummary.isDewPointSpreadNarrowing,
        isValleyColdPool: stormSummary.isValleyColdPool,
        windDirectionDeg: telemetry.windDirectionDeg,
        pressureDelta3HrInHg: stormSummary.pressureDelta3HrInHg,
        siteCalibration,
      }),
    [telemetry, stormSummary, siteCalibration]
  );

  const skyCover = useMemo(
    () =>
      estimateSkyCover({
        solarRadiationWm2: telemetry.solarRadiationWm2,
        cloudBaseStatus: phaseAnalysis.cloudBaseStatus,
        timestampMs: telemetry.lastUpdatedMs || Date.now(),
        latitudeDeg: stationConnection.latitudeDeg,
        longitudeDeg: stationConnection.longitudeDeg,
        timezoneId: stationConnection.timezoneId,
      }),
    [telemetry, phaseAnalysis.cloudBaseStatus, stationConnection]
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

  const estStormPeak = estimateOpenTerrainWind(
    stormSummary.avgWindMph,
    stormSummary.committedPeakGustMph,
    stormSummary.peakGustDirectionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  );

  const calibratedRainIn = stormSummary.calibratedRainAccumBaseIn * rainCalibrationTrim;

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

      {/* Synced Storm Condition Status Banner */}
      <StormConditionStatusBanner
        summary={stormSummary}
        phaseAnalysis={phaseAnalysis}
        rainEventTotalIn={stormSummary.rainAccumIn || telemetry.rainTodayIn}
        effectivePeakGustMph={stormSummary.committedPeakGustMph}
        effectivePeakDirectionDeg={stormSummary.peakGustDirectionDeg}
        openTerrainTrim={openTerrainTrim}
        rainCalibrationTrim={rainCalibrationTrim}
        gustTriggered={gustTriggered}
        lightningTriggered={lightningTriggered}
        gustThresholdMph={gustThresholdMph}
        lightningThresholdMi={lightningAlertDistanceMi}
        unit={windUnit}
        pressureFallWatchActive={isPressureFallWatchActive}
        telemetry={telemetry}
        skyCover={skyCover}
        siteCalibration={siteCalibration}
        isConfigured={isConfigured}
      />

      {/* Core Storm Panels: Precip Phase + Barometer + Lightning */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Precipitation Phase & Winter Microclimate */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Snowflake className="w-4 h-4 text-sky-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Precipitation Phase
                </h3>
              </div>
              <span className="font-mono text-xs font-bold text-sky-600 dark:text-sky-400">
                {phaseAnalysis.label}
              </span>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
              {phaseAnalysis.rationale}
            </p>

            <div className="grid grid-cols-2 gap-2.5 mt-4">
              <MiniMetric
                label="Wet-Bulb"
                value={telemetry.isVerifiedLive ? `${telemetry.wetBulbTempF.toFixed(1)}°F` : '—'}
              />
              <MiniMetric
                label="Delta-T (Evap)"
                value={telemetry.isVerifiedLive ? `${telemetry.deltaTF.toFixed(1)}°F` : '—'}
              />
              <MiniMetric
                label="Dew Pt (Δ1h)"
                value={
                  telemetry.isVerifiedLive
                    ? `${telemetry.dewPointF.toFixed(1)}°F (${stormSummary.dewPointDelta1HrF >= 0 ? '+' : ''}${stormSummary.dewPointDelta1HrF.toFixed(1)}°F)`
                    : '—'
                }
              />
              <MiniMetric
                label="LCL Cloud Base"
                value={phaseAnalysis.cloudBaseFt != null ? `~${phaseAnalysis.cloudBaseFt.toLocaleString()} ft` : '—'}
              />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[#E6ECF5] dark:border-[#1E293B] flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-medium">
            <span
              className={
                phaseAnalysis.surfaceHazard === SurfaceHazardRisk.BLACK_ICE
                  ? 'text-rose-600 dark:text-rose-400'
                  : phaseAnalysis.surfaceHazard === SurfaceHazardRisk.FROST
                  ? 'text-sky-600 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              Surface:{' '}
              {phaseAnalysis.surfaceHazard === SurfaceHazardRisk.NONE
                ? 'Clear'
                : surfaceHazardCompactLabel(phaseAnalysis.surfaceHazard)}
            </span>
            <span className="text-slate-400">·</span>
            <span
              className={
                stormSummary.isValleyColdPool
                  ? 'text-sky-600 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              Cold Pool: {stormSummary.isValleyColdPool ? 'Active' : siteCalibration.valleyColdPool.enabled ? 'Monitoring' : 'Off'}
            </span>
          </div>
        </div>

        {/* Barometric Pressure & Storm Wind/Rain */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-indigo-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Barometer &amp; Storm Totals
                </h3>
              </div>
              <span
                className={`font-mono text-xs font-semibold ${
                  isPressureFallWatchActive
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isPressureFallWatchActive ? 'Fall Watch' : telemetry.pressureTrend}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 mt-4">
              <MiniMetric
                label="Sea-Level Pressure"
                value={telemetry.isVerifiedLive ? `${telemetry.pressureInHg.toFixed(2)} inHg` : '—'}
              />
              <MiniMetric
                label="3h Pressure Δ"
                value={
                  stormSummary.observations.length > 0
                    ? `${stormSummary.pressureDelta3HrInHg >= 0 ? '+' : ''}${stormSummary.pressureDelta3HrInHg.toFixed(2)} inHg`
                    : '—'
                }
                accent={
                  stormSummary.pressureDelta3HrInHg <= -0.06
                    ? 'text-amber-600 dark:text-amber-400'
                    : undefined
                }
              />
              <MiniMetric
                label={`Peak Gust (${stormSummary.interval})`}
                value={
                  stormSummary.windPoints.length > 0
                    ? `${formatWindValue(stormSummary.committedPeakGustMph, windUnit)} ${uLabel} ${degreesToCardinal(stormSummary.peakGustDirectionDeg)}`
                    : '—'
                }
                accent="text-amber-600 dark:text-amber-400"
              />
              <MiniMetric
                label="10m Est Peak"
                value={
                  stormSummary.windPoints.length > 0
                    ? `${formatWindValue(estStormPeak.estPeakGustMph, windUnit)} ${uLabel}`
                    : '—'
                }
                accent="text-sky-600 dark:text-sky-400"
              />
              <MiniMetric
                label={`Rain (${stormSummary.interval})`}
                value={`${stormSummary.rainAccumIn.toFixed(2)} in`}
              />
              <MiniMetric
                label="Calibrated Event"
                value={`${calibratedRainIn.toFixed(2)} in`}
                accent="text-emerald-600 dark:text-emerald-400"
              />
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[#E6ECF5] dark:border-[#1E293B] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <CloudRain className="w-3.5 h-3.5 text-sky-500" />
              Live Rate: {stormSummary.liveRainRateInHr.toFixed(2)} in/hr
            </span>
            <span className="inline-flex items-center gap-1">
              <Wind className="w-3.5 h-3.5 text-slate-400" />
              Temp Δ: {stormSummary.tempDeltaF >= 0 ? '+' : ''}
              {stormSummary.tempDeltaF.toFixed(1)}°F
            </span>
          </div>
        </div>

        {/* Lightning Radar & Log */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <CloudLightning className="w-4 h-4 text-amber-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Lightning Strike Radar
              </h3>
            </div>
            <span className="font-mono-tabular text-xs font-semibold text-slate-600 dark:text-slate-300">
              {stormSummary.lightningStrikeCount} strikes
            </span>
          </div>

          <LightningRadarChart
            strikes={stormSummary.recentStrikes}
            alertDistanceMi={lightningAlertDistanceMi}
            closestStrikeMi={stormSummary.closestStrikeMi}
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
              {stormSummary.closestStrikeMi != null
                ? `${stormSummary.closestStrikeMi.toFixed(1)} mi`
                : 'None in window'}
            </span>
          </div>
        </div>
      </div>

      {/* Storm Window Wind & Pressure Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <WindHistoryChart
          points={stormSummary.windPoints}
          unit={windUnit}
          thresholdMph={gustThresholdMph}
          title={`Storm Wind Trace (${stormSummary.interval})`}
        />
        <PressureDewPointChart
          points={stormSummary.windPoints}
          title={`Barometric Pressure & Dew Point (${stormSummary.interval})`}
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

const MiniMetric: React.FC<{ label: string; value: string; accent?: string }> = ({
  label,
  value,
  accent,
}) => (
  <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-2.5">
    <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate">
      {label}
    </div>
    <div
      className={`text-xs sm:text-sm font-mono-tabular font-bold mt-0.5 truncate ${
        accent ?? 'text-slate-900 dark:text-slate-100'
      }`}
    >
      {value}
    </div>
  </div>
);
