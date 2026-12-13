import React from 'react';
import { AlertTriangle, CheckCircle2, CloudLightning, CloudRain, ShieldAlert, Wind } from 'lucide-react';
import {
  FrontalRegime,
  PrecipitationPhaseAnalysis,
  SiteCalibrationConfig,
  SkyCoverEstimate,
  StormConditionLevel,
  StormTelemetrySummary,
  SurfaceHazardRisk,
  ValleyColdPoolStage,
  WindTelemetry,
  WindUnit,
} from '../engine/types';
import { estimateOpenTerrainWind } from '../engine/calibration';
import { resolveStormConditionLevel } from '../engine/meteorology';
import { degreesToCardinal, formatWindValue, windUnitLabel } from '../engine/units';

interface StormConditionStatusBannerProps {
  summary: StormTelemetrySummary;
  phaseAnalysis: PrecipitationPhaseAnalysis;
  rainEventTotalIn: number;
  effectivePeakGustMph: number;
  effectivePeakDirectionDeg: number;
  openTerrainTrim: number;
  rainCalibrationTrim: number;
  gustTriggered: boolean;
  lightningTriggered: boolean;
  gustThresholdMph: number;
  lightningThresholdMi: number;
  unit: WindUnit;
  pressureFallWatchActive: boolean;
  telemetry: WindTelemetry;
  skyCover: SkyCoverEstimate;
  siteCalibration: SiteCalibrationConfig;
  isConfigured: boolean;
  onOpenStormCenter?: () => void;
}

export const StormConditionStatusBanner: React.FC<StormConditionStatusBannerProps> = ({
  summary,
  phaseAnalysis,
  rainEventTotalIn,
  effectivePeakGustMph,
  effectivePeakDirectionDeg,
  openTerrainTrim,
  rainCalibrationTrim,
  gustTriggered,
  lightningTriggered,
  gustThresholdMph,
  lightningThresholdMi,
  unit,
  pressureFallWatchActive,
  telemetry,
  skyCover,
  siteCalibration,
  isConfigured,
  onOpenStormCenter,
}) => {
  const hasLiveData = isConfigured && (telemetry.isVerifiedLive || summary.observations.length > 0);
  const frontal = summary.frontalBoundary;
  const level = hasLiveData
    ? resolveStormConditionLevel({
        gustTriggered,
        lightningTriggered,
        pressureFallWatchActive,
        phaseAnalysis,
        liveRainRateInHr: summary.liveRainRateInHr,
        isHapticPrecipOnsetActive: summary.isHapticPrecipOnsetActive,
        frontalRegime: frontal.regime,
      })
    : StormConditionLevel.QUIET;

  const estPeak = estimateOpenTerrainWind(
    summary.avgWindMph,
    effectivePeakGustMph,
    effectivePeakDirectionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  );

  const calibratedEventRain = rainEventTotalIn * rainCalibrationTrim;

  let headline = !isConfigured
    ? 'Awaiting Station Connection'
    : !hasLiveData
    ? 'Connecting to Station…'
    : frontal.regime === FrontalRegime.QUIET_FRONTAL_SHIFT
    ? 'Quiet Frontal Shift Detected'
    : 'All Clear · Quiet Weather';
  let detail = !isConfigured
    ? 'Connect your WeatherFlow Tempest station in Settings to begin live storm & gust monitoring.'
    : !hasLiveData
    ? 'Fetching live WeatherFlow observations and 24h barometric history…'
    : frontal.regime === FrontalRegime.QUIET_FRONTAL_SHIFT
    ? frontal.summary
    : `${skyCover.label} · ${telemetry.pressureInHg.toFixed(2)} inHg (${telemetry.pressureTrend}) · ${phaseAnalysis.rationale}`;

  if (hasLiveData && level === StormConditionLevel.WARNING) {
    const reasons: string[] = [];
    if (lightningTriggered && summary.closestStrikeMi != null) {
      reasons.push(`Lightning ${summary.closestStrikeMi.toFixed(1)} mi (≤ ${lightningThresholdMi} mi)`);
    }
    if (gustTriggered) {
      reasons.push(
        `Peak Gust ${formatWindValue(effectivePeakGustMph, unit)} ${windUnitLabel(unit)} (≥ ${formatWindValue(gustThresholdMph, unit)} ${windUnitLabel(unit)})`
      );
    }
    if (phaseAnalysis.surfaceHazard === SurfaceHazardRisk.BLACK_ICE) {
      reasons.push('Black Ice / Freezing Surface Hazard');
    }
    headline = 'Active Weather Warning';
    detail = reasons.join(' · ') || phaseAnalysis.rationale;
  } else if (hasLiveData && level === StormConditionLevel.WATCH) {
    const reasons: string[] = [];
    if (frontal.regime === FrontalRegime.ACTIVE_STORM_FRONT) {
      reasons.push(
        `Active Storm Front (${frontal.fromCardinal}→${frontal.toCardinal}, ΔTd ${frontal.dewPointDeltaF.toFixed(1)}°F)`
      );
    }
    if (pressureFallWatchActive) {
      reasons.push(`Pressure Falling ${summary.pressureDelta3HrInHg.toFixed(2)} inHg / 3h`);
    }
    if (summary.liveRainRateInHr >= 0.01 || summary.isHapticPrecipOnsetActive) {
      reasons.push(
        `${phaseAnalysis.label} Active (${summary.liveRainRateInHr.toFixed(2)} in/hr · Cal ${calibratedEventRain.toFixed(2)} in)`
      );
    }
    if (phaseAnalysis.surfaceHazard === SurfaceHazardRisk.FROST) {
      reasons.push(
        phaseAnalysis.valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE
          ? `Valley Cold Pool • Fog / Frost Risk (Δz ${Math.round(phaseAnalysis.basinReliefFt)} ft)`
          : 'Radiational Frost Advisory'
      );
    } else if (phaseAnalysis.valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION) {
      reasons.push(
        `Valley Cold Pool • Fog / Frost Risk (Spread ${phaseAnalysis.dewPointSpreadF.toFixed(1)}°F)`
      );
    } else if (phaseAnalysis.fogRisk) {
      reasons.push(`Ground Fog Advisory (Spread ${phaseAnalysis.dewPointSpreadF.toFixed(1)}°F)`);
    }
    headline =
      frontal.regime === FrontalRegime.ACTIVE_STORM_FRONT
        ? 'Active Storm Front Watch'
        : phaseAnalysis.valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION
        ? 'Valley Cold Pool • Fog / Frost Watch'
        : 'Weather Watch Active';
    detail = reasons.join(' · ') || phaseAnalysis.rationale;
  }

  const toneClasses =
    level === StormConditionLevel.WARNING
      ? 'bg-rose-500/10 dark:bg-rose-950/35 border-rose-500/40 text-rose-900 dark:text-rose-100'
      : level === StormConditionLevel.WATCH
      ? 'bg-amber-500/10 dark:bg-amber-950/35 border-amber-500/40 text-amber-950 dark:text-amber-100'
      : 'bg-emerald-500/8 dark:bg-emerald-950/30 border-emerald-500/35 text-emerald-950 dark:text-emerald-100';

  const iconColor =
    level === StormConditionLevel.WARNING
      ? 'text-rose-600 dark:text-rose-400'
      : level === StormConditionLevel.WATCH
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-emerald-600 dark:text-emerald-400';

  const Icon =
    level === StormConditionLevel.WARNING
      ? lightningTriggered
        ? CloudLightning
        : ShieldAlert
      : level === StormConditionLevel.WATCH
      ? summary.liveRainRateInHr >= 0.01
        ? CloudRain
        : AlertTriangle
      : CheckCircle2;

  return (
    <div
      onClick={onOpenStormCenter}
      role={onOpenStormCenter ? 'button' : undefined}
      tabIndex={onOpenStormCenter ? 0 : undefined}
      onKeyDown={
        onOpenStormCenter
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') onOpenStormCenter();
            }
          : undefined
      }
      className={`w-full rounded-2xl border px-4 py-3.5 transition-colors ${toneClasses} ${
        onOpenStormCenter ? 'cursor-pointer hover:brightness-105' : ''
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-3 min-w-0">
          <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${iconColor}`} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-semibold tracking-tight">{headline}</span>
              {isConfigured && (
                <span className="text-xs font-mono-tabular opacity-80">
                  · {summary.interval} window
                </span>
              )}
              {isConfigured && telemetry.isVerifiedLive && phaseAnalysis.valleyColdPoolBadgeLabel && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold border whitespace-nowrap ${
                    phaseAnalysis.valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/40'
                      : 'bg-sky-500/15 text-sky-800 dark:text-sky-200 border-sky-500/40'
                  }`}
                >
                  {phaseAnalysis.valleyColdPoolBadgeLabel}
                </span>
              )}
            </div>
            <p className="text-xs opacity-85 mt-0.5 leading-relaxed">{detail}</p>
          </div>
        </div>

        {hasLiveData && (
          <div className="flex items-center gap-4 text-xs font-mono-tabular shrink-0 pl-8 sm:pl-0">
            <div className="flex items-center gap-1.5">
              <Wind className="w-3.5 h-3.5 opacity-70" />
              <span>
                Peak {formatWindValue(effectivePeakGustMph, unit)} {windUnitLabel(unit)}{' '}
                {degreesToCardinal(effectivePeakDirectionDeg)}
              </span>
            </div>
            {estPeak.effectiveMultiplier > 1.02 && (
              <span className="hidden md:inline opacity-75">
                10m Est {formatWindValue(estPeak.estPeakGustMph, unit)} {windUnitLabel(unit)}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
