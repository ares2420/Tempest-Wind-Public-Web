import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudFog,
  CloudLightning,
  CloudRain,
  ShieldAlert,
  Wind,
} from 'lucide-react';
import {
  FrontalRegime,
  PrecipitationPhase,
  PrecipitationPhaseAnalysis,
  SiteCalibrationConfig,
  SkyCoverEstimate,
  StormConditionLevel,
  StormSystemLifecycleStage,
  StormTelemetrySummary,
  SurfaceHazardRisk,
  SynopticPressureRegime,
  ValleyColdPoolStage,
  WindAlertSource,
  WindTelemetry,
  WindUnit,
} from '../engine/types';
import { calibrateRainRate, estimateOpenTerrainWind } from '../engine/calibration';
import {
  formatPrecipTypeBannerLabel,
  isFrontalPassageRegime,
  resolveStormConditionLevel,
  resolveSynopticPressureRegime,
} from '../engine/meteorology';
import { degreesToCardinal, formatTimeHMS, formatWindValue, windUnitLabel } from '../engine/units';

export interface Rolling30mPeakGust {
  est10mPeakGustMph: number;
  rawGustFor10mPeakMph: number;
  est10mPeakDirectionDeg: number;
  est10mPeakTimestampMs: number | null;
  rawPeakGustMph: number;
  est10mForRawPeakMph: number;
  rawPeakDirectionDeg: number;
  rawPeakTimestampMs: number | null;
}

interface StormConditionStatusBannerProps {
  summary: StormTelemetrySummary;
  recent60mSummary?: StormTelemetrySummary;
  phaseAnalysis: PrecipitationPhaseAnalysis;
  rainEventTotalIn: number;
  todayRainIn?: number;
  effectivePeakGustMph: number;
  effectivePeakDirectionDeg: number;
  effectivePeakTimestampMs?: number | null;
  effective10mPeakGustMph?: number;
  effective10mPeakDirectionDeg?: number;
  effective10mPeakTimestampMs?: number | null;
  rolling30mPeak?: Rolling30mPeakGust;
  liveFeelsLikeTempF?: number;
  liveAvgWindMph?: number;
  liveEst10mAvgWindMph?: number;
  liveWindDirectionDeg?: number;
  alertsEnabled?: boolean;
  windAlertSource?: WindAlertSource;
  timezoneId?: string;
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
  pinned?: boolean;
  onOpenStormCenter?: () => void;
}

interface CoActivePill {
  id: string;
  label: string;
  toneClass: string;
}

export const StormConditionStatusBanner: React.FC<StormConditionStatusBannerProps> = ({
  summary,
  recent60mSummary,
  phaseAnalysis,
  rainEventTotalIn,
  todayRainIn,
  effectivePeakGustMph,
  effectivePeakDirectionDeg,
  effectivePeakTimestampMs = null,
  effective10mPeakGustMph,
  effective10mPeakDirectionDeg,
  effective10mPeakTimestampMs = null,
  rolling30mPeak,
  liveFeelsLikeTempF,
  liveAvgWindMph,
  liveEst10mAvgWindMph,
  liveWindDirectionDeg,
  alertsEnabled = true,
  windAlertSource = WindAlertSource.ADJUSTED_10M,
  timezoneId = '',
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
  pinned = false,
  onOpenStormCenter,
}) => {
  const hasLiveData = isConfigured && (telemetry.isVerifiedLive || summary.observations.length > 0);
  const frontal = summary.frontalBoundary;
  const approaching = summary.approachingSystem;
  const lifecycle = summary.stormLifecycle;
  const squall = summary.squallLine;
  const gusty = summary.gustyConditions;
  const severeConvective = summary.severeConvective;
  const tropicalWatch = summary.tropicalStormWatch;
  const seaLakeBreeze = summary.seaLakeBreeze;
  const lakeEffectSnowActive = Boolean(
    phaseAnalysis.lakeEffectSnowRisk || summary.lakeEffectSnow.active
  );
  const downslopeWarming = summary.downslopeWarming;

  const estPeak = estimateOpenTerrainWind(
    summary.avgWindMph,
    effectivePeakGustMph,
    effectivePeakDirectionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  );

  const is10mAlertSource = windAlertSource !== WindAlertSource.RAW_SENSOR;
  const resolved10mPeakGustMph = effective10mPeakGustMph ?? estPeak.estPeakGustMph;
  const resolved10mPeakDirDeg = effective10mPeakDirectionDeg ?? effectivePeakDirectionDeg;
  const resolved10mPeakTsMs = effective10mPeakTimestampMs ?? effectivePeakTimestampMs;
  const primaryBannerPeakGustMph = is10mAlertSource ? resolved10mPeakGustMph : effectivePeakGustMph;
  const primaryBannerPeakDirDeg = is10mAlertSource ? resolved10mPeakDirDeg : effectivePeakDirectionDeg;
  const primaryBannerPeakTsMs = is10mAlertSource ? resolved10mPeakTsMs : effectivePeakTimestampMs;

  const uLabel = windUnitLabel(unit);
  const rawPeakStr = `${formatWindValue(effectivePeakGustMph, unit)} ${uLabel}`;
  const est10mPeakStr = `${formatWindValue(resolved10mPeakGustMph, unit)} ${uLabel}`;
  const threshStr = `${formatWindValue(gustThresholdMph, unit, 0)} ${uLabel}`;

  // Shared 30-minute rolling peak gust check (gates both header Peak readout and Marquee Slot 1)
  const peak30m10mMph = rolling30mPeak
    ? rolling30mPeak.est10mPeakGustMph
    : resolved10mPeakGustMph;
  const peak30mRawFor10mMph = rolling30mPeak
    ? rolling30mPeak.rawGustFor10mPeakMph
    : effectivePeakGustMph;
  const peak30mRawMph = rolling30mPeak
    ? rolling30mPeak.rawPeakGustMph
    : effectivePeakGustMph;
  const peak30m10mForRawMph = rolling30mPeak
    ? rolling30mPeak.est10mForRawPeakMph
    : resolved10mPeakGustMph;
  const peak30mDirDeg = is10mAlertSource
    ? rolling30mPeak?.est10mPeakDirectionDeg ?? primaryBannerPeakDirDeg
    : rolling30mPeak?.rawPeakDirectionDeg ?? primaryBannerPeakDirDeg;
  const peak30mTsMs = is10mAlertSource
    ? rolling30mPeak?.est10mPeakTimestampMs ?? primaryBannerPeakTsMs
    : rolling30mPeak?.rawPeakTimestampMs ?? primaryBannerPeakTsMs;
  const active30mGustMph = is10mAlertSource ? peak30m10mMph : peak30mRawMph;
  const has30mThresholdGust =
    hasLiveData && active30mGustMph >= gustThresholdMph && active30mGustMph > 0;
  const is30mWindAlertActive = alertsEnabled && has30mThresholdGust;

  const rawRainRateInHr = Math.max(0, summary.liveRainRateInHr);
  const calibratedRainRateInHr = calibrateRainRate(rawRainRateInHr, rainCalibrationTrim);
  const resolvedTodayRainIn = Math.max(0, todayRainIn ?? telemetry.rainTodayIn ?? rainEventTotalIn);

  // 4-Stage Storm System Lifecycle states
  // Stage 2: Active Rain / Snow (Raw Rain Rate > 0.00 in/hr or immediate live onset)
  const isActivePrecipCondition =
    hasLiveData &&
    (rawRainRateInHr > 0.0005 ||
      lifecycle.stage === StormSystemLifecycleStage.ACTIVE_PRECIPITATION);

  // Stage 3: Mid-Storm Dry Lull (Active System • Break in Precip)
  const isActiveSystemBreakCondition =
    hasLiveData &&
    !isActivePrecipCondition &&
    lifecycle.stage === StormSystemLifecycleStage.ACTIVE_SYSTEM_BREAK;

  // Stage 1: Pre-Storm Arrival (Approaching System — strictly 0.00 in raw rain in past 2h)
  const isApproachingSystemCondition =
    hasLiveData &&
    !isActivePrecipCondition &&
    !isActiveSystemBreakCondition &&
    lifecycle.stage === StormSystemLifecycleStage.APPROACHING_SYSTEM;

  // Elevated Wind / Gust Watch: approaching active alert threshold (>= 80%, min 12 mph)
  const elevatedWindWatchActive =
    hasLiveData &&
    !gustTriggered &&
    (primaryBannerPeakGustMph >= Math.max(12, gustThresholdMph * 0.8) ||
      (!is10mAlertSource && resolved10mPeakGustMph >= 20.0));

  const isTropicalHurricaneForce =
    hasLiveData && tropicalWatch.active && tropicalWatch.severity === 'hurricane_gale';
  const isTropicalStormWatch =
    hasLiveData && tropicalWatch.active && tropicalWatch.severity === 'tropical_storm';

  const hasActiveStormAlert =
    hasLiveData &&
    (severeConvective.active ||
      isTropicalHurricaneForce ||
      gustTriggered ||
      lightningTriggered ||
      squall.active ||
      gusty.lowLevelShearWatchActive ||
      phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN);

  const level = hasLiveData
    ? resolveStormConditionLevel({
        gustTriggered,
        lightningTriggered,
        pressureFallWatchActive:
          pressureFallWatchActive &&
          !lifecycle.isCleanDeparture &&
          (isApproachingSystemCondition || isActiveSystemBreakCondition),
        phaseAnalysis,
        liveRainRateInHr: rawRainRateInHr,
        isHapticPrecipOnsetActive: isActivePrecipCondition,
        frontalRegime: frontal.regime,
        squallLineActive: squall.active,
        lowLevelShearWatchActive: gusty.lowLevelShearWatchActive,
        heavyRainWatchActive: summary.heavyRainWatchActive,
        elevatedWindWatchActive,
        gustyConditionsActive: gusty.active,
        approachingSystemActive: isApproachingSystemCondition,
        activeSystemBreakActive: isActiveSystemBreakCondition,
        severeConvectiveActive: severeConvective.active,
        tropicalHurricaneForceActive: isTropicalHurricaneForce,
        tropicalStormWatchActive: isTropicalStormWatch,
        seaLakeBreezeActive: seaLakeBreeze.active,
        downslopeWarmingActive: downslopeWarming.active,
        lakeEffectSnowActive,
      })
    : StormConditionLevel.QUIET;

  const synopticRegime = hasLiveData
    ? resolveSynopticPressureRegime({
        pressureInHg: telemetry.pressureInHg,
        pressureDelta3HrInHg: summary.pressureDelta3HrInHg,
        hasActiveStormAlert,
        approachingSystemActive: isApproachingSystemCondition || isActiveSystemBreakCondition,
      })
    : { regime: SynopticPressureRegime.NEUTRAL, label: null };

  // Build compact co-active surface hazard & fog pills displayed underneath the marquee line
  const coActivePills: CoActivePill[] = [];
  const coActiveSubtextParts: string[] = [];

  if (hasLiveData) {
    if (phaseAnalysis.isActiveFog) {
      coActivePills.push({
        id: 'active-fog',
        label: '🌫️ Active Fog',
        toneClass:
          'bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 border-indigo-500/45',
      });
      coActiveSubtextParts.push(
        `🌫️ Active Fog (Spread ${phaseAnalysis.dewPointSpreadF.toFixed(1)}°F)`
      );
    }

    if (phaseAnalysis.surfaceHazard === SurfaceHazardRisk.BLACK_ICE) {
      coActivePills.push({
        id: 'black-ice',
        label: '🧊 Black Ice Risk',
        toneClass:
          'bg-rose-500/15 text-rose-800 dark:text-rose-200 border-rose-500/45',
      });
      coActiveSubtextParts.push('🧊 Black Ice Risk');
    } else if (phaseAnalysis.surfaceHazard === SurfaceHazardRisk.FROST) {
      coActivePills.push({
        id: 'frost',
        label: '❄️ Frost Advisory',
        toneClass:
          'bg-sky-500/15 text-sky-800 dark:text-sky-200 border-sky-500/45',
      });
      coActiveSubtextParts.push('❄️ Frost Advisory');
    }

    if (phaseAnalysis.valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE) {
      const isStage2 =
        phaseAnalysis.valleyColdPoolStage === ValleyColdPoolStage.STAGE_2_SATURATION;
      const pillLabel =
        phaseAnalysis.valleyColdPoolPillLabel ??
        (isStage2 ? 'Valley Cold Pool • Fog' : 'Valley Cold Pool');
      const marqueeLabel = phaseAnalysis.valleyColdPoolBadgeLabel ?? pillLabel;
      coActivePills.push({
        id: 'valley-cold-pool',
        label: pillLabel,
        toneClass: isStage2
          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/45'
          : 'bg-sky-500/15 text-sky-800 dark:text-sky-200 border-sky-500/45',
      });
      coActiveSubtextParts.push(
        `${marqueeLabel} (Δz ${Math.round(phaseAnalysis.basinReliefFt)} ft)`
      );
    }

    if (lakeEffectSnowActive) {
      coActivePills.push({
        id: 'lake-effect-snow',
        label: '❄️ Lake-Effect Snow Band Risk',
        toneClass:
          'bg-sky-500/15 text-sky-800 dark:text-sky-200 border-sky-500/45',
      });
      coActiveSubtextParts.push('❄️ Lake-Effect Snow Band Risk');
    }

    if (seaLakeBreeze.active) {
      coActivePills.push({
        id: 'sea-lake-breeze',
        label: 'Sea / Lake Breeze Front',
        toneClass:
          'bg-cyan-500/15 text-cyan-800 dark:text-cyan-200 border-cyan-500/45',
      });
      coActiveSubtextParts.push(seaLakeBreeze.summary);
    }

    if (downslopeWarming.active) {
      coActivePills.push({
        id: 'downslope-warming',
        label: 'Downslope Warming (Foehn / Chinook)',
        toneClass:
          'bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-500/45',
      });
      coActiveSubtextParts.push(downslopeWarming.summary);
    }

    if (level === StormConditionLevel.QUIET && synopticRegime.label) {
      coActivePills.push({
        id: 'synoptic-regime',
        label: synopticRegime.label,
        toneClass:
          'bg-emerald-500/12 text-emerald-800 dark:text-emerald-200 border-emerald-500/35',
      });
    }

    if (
      level === StormConditionLevel.QUIET &&
      frontal.regime === FrontalRegime.RIDGE_RETURN_FLOW
    ) {
      coActivePills.push({
        id: 'ridge-return-flow',
        label: 'Ridge Axis / Return Flow',
        toneClass:
          'bg-emerald-500/12 text-emerald-800 dark:text-emerald-200 border-emerald-500/35',
      });
    }
  }

  const pDelta3hFormatted = `${summary.pressureDelta3HrInHg >= 0 ? '+' : ''}${summary.pressureDelta3HrInHg.toFixed(2)}`;
  const pDelta1hFormatted = `${summary.pressureDelta1HrInHg >= 0 ? '+' : ''}${summary.pressureDelta1HrInHg.toFixed(2)}`;
  const precipTypeLabel = formatPrecipTypeBannerLabel(phaseAnalysis);

  // Determine whether the active blue/cyan Precipitation banner leads Tier 2
  const isBlueCyanPrecipBanner =
    hasLiveData && level === StormConditionLevel.WATCH && (summary.heavyRainWatchActive || isActivePrecipCondition);

  // Strict Priority Hierarchy:
  // 1. Severe Alerts: Active Storm Alert -> Squall Line / Gust Front -> Low-Level Shear Watch
  // 2. 4-Stage Storm System Lifecycle & Watches:
  //    Stage 2 Active Precipitation (Heavy Rain Watch / Active Precipitation • [P-Type])
  //    Stage 3 Mid-Storm Dry Lull (Active System • Break in Precip)
  //    Post-frontal / Elevated Wind / Gusty Conditions Watches
  //    Stage 1 Pre-Storm Arrival (Approaching System — strictly 0.00 in rain in past 2h)
  //    Frontal Passages
  // 3. Advisories: Active Fog Advisory
  // 4. Stage 4 Clean Departure / All Clear live summary (with Synoptic Pressure Regime)
  let headline = !isConfigured
    ? 'Awaiting Station Connection'
    : !hasLiveData
    ? 'Connecting to Station…'
    : 'All Clear · Quiet Weather';

  let primaryDetail = !isConfigured
    ? 'Connect your WeatherFlow Tempest station in Settings to begin live storm, frontal, and gust monitoring.'
    : !hasLiveData
    ? 'Fetching live WeatherFlow observations and 24h barometric history…'
    : `${skyCover.label} · ${telemetry.airTempF.toFixed(1)}°F · ${telemetry.pressureInHg.toFixed(2)} inHg (${telemetry.pressureTrend}) · ${phaseAnalysis.boundaryLayerLabel}`;

  if (hasLiveData && level === StormConditionLevel.WARNING) {
    const reasons: string[] = [];
    if (severeConvective.active) {
      reasons.push(severeConvective.summary);
    }
    if (isTropicalHurricaneForce) {
      reasons.push(tropicalWatch.summary);
    }
    if (lightningTriggered && summary.closestStrikeMi != null) {
      reasons.push(
        `Lightning ${summary.closestStrikeMi.toFixed(1)} mi (≤ ${lightningThresholdMi} mi)`
      );
    }
    if (gustTriggered) {
      reasons.push(
        is10mAlertSource
          ? `10m Peak Gust ${est10mPeakStr} (Raw ${rawPeakStr}) exceeded ${threshStr} threshold`
          : `Raw Peak Gust ${rawPeakStr} (10m ${est10mPeakStr}) exceeded ${threshStr} threshold`
      );
    }
    if (phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN) {
      reasons.push(
        `Freezing Rain / Glaze (${telemetry.airTempF.toFixed(1)}°F, Tw ${telemetry.wetBulbTempF.toFixed(1)}°F)`
      );
    }
    if (squall.active) {
      reasons.push(squall.summary);
    }
    if (gusty.lowLevelShearWatchActive) {
      reasons.push(gusty.summary);
    }
    if (isActivePrecipCondition) {
      reasons.push(
        `Rate ${rawRainRateInHr.toFixed(2)} in/hr • Cal. ${calibratedRainRateInHr.toFixed(2)} in/hr • Today ${resolvedTodayRainIn.toFixed(2)} in • Pressure ${telemetry.pressureInHg.toFixed(2)} inHg (${pDelta3hFormatted} inHg/3h)`
      );
    }

    // Top Red Banner Priority: Elevated Tornadic Activity Risk -> Tropical Hurricane Force -> Active Storm Alert -> Squall Line -> Shear
    if (severeConvective.active) {
      headline = '⚠️ Elevated Tornadic Activity Risk — Check NWS';
    } else if (isTropicalHurricaneForce) {
      headline = 'Tropical / Rapid-Deepening Watch';
    } else if (
      lightningTriggered ||
      gustTriggered ||
      phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN
    ) {
      headline = 'Active Storm Alert';
    } else if (squall.active) {
      headline = 'Squall Line / Gust Front';
    } else {
      headline = 'Low-Level Shear Watch';
    }
    const cleanReasons = reasons.map((r) => {
      const escaped = headline.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return r.replace(new RegExp(`^(?:${escaped}\\s*[:\\-–—•]\\s*)+`, 'i'), '').trim();
    });
    primaryDetail = cleanReasons.join(' • ') || phaseAnalysis.rationale;
  } else if (hasLiveData && level === StormConditionLevel.WATCH) {
    const reasons: string[] = [];

    if (isTropicalStormWatch) {
      reasons.push(tropicalWatch.summary);
    }

    // Stage 2: Lead with exact Active Precipitation / Heavy Rain telemetry when raining
    if (summary.heavyRainWatchActive || isActivePrecipCondition) {
      reasons.push(
        `Rate ${rawRainRateInHr.toFixed(2)} in/hr • Cal. ${calibratedRainRateInHr.toFixed(2)} in/hr • Today ${resolvedTodayRainIn.toFixed(2)} in • Pressure ${telemetry.pressureInHg.toFixed(2)} inHg (${pDelta3hFormatted} inHg/3h)`
      );
    } else if (isActiveSystemBreakCondition) {
      // Stage 3: Mid-Storm Dry Lull (Active System • Break in Precip)
      reasons.push(
        `Last rain < 2h ago • Pressure ${telemetry.pressureInHg.toFixed(2)} inHg (${pDelta3hFormatted} inHg/3h) • Additional bands possible`
      );
    }

    if (elevatedWindWatchActive) {
      reasons.push(
        is10mAlertSource
          ? `10m Peak Gust ${est10mPeakStr} (Raw ${rawPeakStr}) approaching ${threshStr} threshold`
          : `Raw Peak Gust ${rawPeakStr} (10m ${est10mPeakStr}) approaching ${threshStr} threshold`
      );
    }

    if (gusty.active) {
      reasons.push(
        `Gust Factor ${gusty.gustFactor.toFixed(1)}x (Peak ${formatWindValue(gusty.rawPeakGustMph, unit)} ${uLabel} raw / ${formatWindValue(gusty.est10mPeakGustMph, unit)} ${uLabel} 10m)`
      );
    }

    if (seaLakeBreeze.active) {
      reasons.push(seaLakeBreeze.summary);
    }

    if (downslopeWarming.active) {
      reasons.push(downslopeWarming.summary);
    }

    if (lakeEffectSnowActive) {
      reasons.push(phaseAnalysis.lakeEffectSnowSummary ?? summary.lakeEffectSnow.summary);
    }

    if (isApproachingSystemCondition) {
      // Stage 1: Pre-Storm Arrival (strictly 0.00 in rain in past 2h)
      const clearSkyNote =
        !skyCover.isNight && skyCover.clearSkyRatio != null
          ? ` (${Math.min(100, Math.max(0, Math.round(skyCover.clearSkyRatio * 100)))}% clear-sky)`
          : '';
      reasons.push(
        `Barometer ${pDelta3hFormatted} inHg/3h (${pDelta1hFormatted} inHg/1h) • Sky ${skyCover.label}${clearSkyNote}${approaching.triggerReason ? ` • ${approaching.triggerReason}` : ''} • Pressure ${telemetry.pressureInHg.toFixed(2)} inHg`
      );
    }

    if (isFrontalPassageRegime(frontal.regime)) {
      reasons.push(
        `${frontal.label} (${frontal.fromCardinal}→${frontal.toCardinal}, ΔTd ${frontal.dewPointDeltaF >= 0 ? '+' : ''}${frontal.dewPointDeltaF.toFixed(1)}°F)`
      );
    }

    // Select specific highest-priority Tier 2 headline
    if (isTropicalStormWatch) {
      headline = 'Tropical / Rapid-Deepening Watch';
    } else if (summary.heavyRainWatchActive) {
      headline = 'Heavy Rain Watch';
    } else if (isActivePrecipCondition) {
      headline = `Active Precipitation • ${precipTypeLabel}`;
    } else if (isActiveSystemBreakCondition) {
      headline = 'Active System • Break in Precip';
    } else if (elevatedWindWatchActive) {
      headline = 'Elevated Wind / Gust Watch';
    } else if (gusty.active) {
      headline = 'Gusty Conditions Watch';
    } else if (seaLakeBreeze.active) {
      headline = 'Sea / Lake Breeze Front';
    } else if (downslopeWarming.active) {
      headline = 'Downslope Warming (Foehn / Chinook)';
    } else if (lakeEffectSnowActive) {
      headline = '❄️ Lake-Effect Snow Band Risk';
    } else if (isApproachingSystemCondition) {
      headline = 'Approaching System';
    } else if (isFrontalPassageRegime(frontal.regime)) {
      headline = frontal.label;
    } else {
      headline = 'Approaching System';
    }

    primaryDetail = reasons.join(' • ') || phaseAnalysis.rationale;
  } else if (hasLiveData && level === StormConditionLevel.ADVISORY) {
    headline = 'Active Fog Advisory';
    primaryDetail = `Low visibility / radiation fog risk (Spread ${phaseAnalysis.dewPointSpreadF.toFixed(1)}°F · ${phaseAnalysis.cloudBaseStatus} · ${telemetry.pressureInHg.toFixed(2)} inHg)`;
  } else if (hasLiveData) {
    // Stage 4: All Clear live summary + Synoptic Pressure Regime
    const synopticTag =
      synopticRegime.regime === SynopticPressureRegime.HIGH_PRESSURE_RIDGE
        ? ` • High-Pressure Ridge (${telemetry.pressureInHg.toFixed(2)} inHg)`
        : synopticRegime.regime === SynopticPressureRegime.HIGH_PRESSURE_RELAXING
        ? ` • High Pressure Relaxing (${telemetry.pressureInHg.toFixed(2)} inHg)`
        : synopticRegime.regime === SynopticPressureRegime.BROAD_LOW_TROUGH
        ? ` • Broad Low / Trough (${telemetry.pressureInHg.toFixed(2)} inHg)`
        : '';
    primaryDetail = `${skyCover.label} · ${telemetry.airTempF.toFixed(1)}°F · ${telemetry.pressureInHg.toFixed(2)} inHg (${telemetry.pressureTrend}) · ${phaseAnalysis.boundaryLayerLabel}${synopticTag}`;
  }

  // Build continuous additive chained marquee across ALL active alert categories
  // (deduplicated to 1 entry per category, using 30m rolling peak for wind gusts) + LIVE slot.
  const fullMarqueeText = (() => {
    if (!hasLiveData) {
      return primaryDetail;
    }

    const marqueeSlots: string[] = [];

    // Slot 1 (if active): HIGH WIND ALERT (30m Peak) — strictly gated on >= alertThreshold in last 30m
    if (is30mWindAlertActive) {
      const timeStampSuffix =
        peak30mTsMs != null && peak30mTsMs > 0
          ? ` @ ${formatTimeHMS(peak30mTsMs, timezoneId)}`
          : '';
      if (is10mAlertSource) {
        marqueeSlots.push(
          `HIGH WIND ALERT (30m Peak): 10m Gust ${formatWindValue(peak30m10mMph, unit)} ${uLabel} (Raw ${formatWindValue(peak30mRawFor10mMph, unit)}) > ${threshStr}${timeStampSuffix}`
        );
      } else {
        marqueeSlots.push(
          `HIGH WIND ALERT (30m Peak): Raw Gust ${formatWindValue(peak30mRawMph, unit)} ${uLabel} (10m ${formatWindValue(peak30m10mForRawMph, unit)}) > ${threshStr}${timeStampSuffix}`
        );
      }
    }

    // Slot 2 (if active within 60m): SQUALL / FRONTAL
    const recent60m = recent60mSummary ?? summary;
    const squallFrontalParts: string[] = [];
    if (recent60m.severeConvective.active) {
      squallFrontalParts.push('Elevated Tornadic Risk (Check NWS)');
    }
    if (recent60m.squallLine.active) {
      squallFrontalParts.push('Squall Line / Gust Front');
    }
    if (recent60m.gustyConditions.lowLevelShearWatchActive) {
      squallFrontalParts.push('Low-Level Shear Watch');
    } else if (recent60m.gustyConditions.active) {
      squallFrontalParts.push(`Gusty (${recent60m.gustyConditions.gustFactor.toFixed(1)}x)`);
    }
    if (isFrontalPassageRegime(recent60m.frontalBoundary.regime)) {
      squallFrontalParts.push(
        `${recent60m.frontalBoundary.label} (${recent60m.frontalBoundary.fromCardinal}→${recent60m.frontalBoundary.toCardinal})`
      );
    }
    if (recent60m.seaLakeBreeze.active) {
      squallFrontalParts.push('Sea / Lake Breeze Front');
    }
    if (recent60m.downslopeWarming.active) {
      squallFrontalParts.push('Downslope Warming (Foehn / Chinook)');
    }
    if (squallFrontalParts.length > 0) {
      marqueeSlots.push(`SQUALL / FRONTAL: ${squallFrontalParts.join(' / ')}`);
    }

    // Slot 3 (if active): SYSTEM / PRESSURE
    let systemPressureStatus: string | null = null;
    if (tropicalWatch.active) {
      systemPressureStatus = `Tropical / Rapid-Deepening Watch (${telemetry.pressureInHg.toFixed(2)} inHg, ${pDelta3hFormatted} inHg/3h)`;
    } else if (isActiveSystemBreakCondition) {
      systemPressureStatus = `Active System • Break in Precip (${telemetry.pressureInHg.toFixed(2)} inHg, ${pDelta3hFormatted} inHg/3h)`;
    } else if (isApproachingSystemCondition) {
      systemPressureStatus = `Approaching System (${pDelta3hFormatted} inHg/3h${approaching.triggerReason ? `, ${approaching.triggerReason}` : ''})`;
    } else if (pressureFallWatchActive && !lifecycle.isCleanDeparture) {
      systemPressureStatus = `Pressure Fall Watch (${pDelta3hFormatted} inHg/3h)`;
    }
    if (systemPressureStatus) {
      marqueeSlots.push(`SYSTEM / PRESSURE: ${systemPressureStatus}`);
    }

    // Slot 4 (if active): PRECIP / SURFACE HAZARD
    const precipHazardParts: string[] = [];
    if (lightningTriggered && summary.closestStrikeMi != null) {
      precipHazardParts.push(`Lightning ${summary.closestStrikeMi.toFixed(1)} mi`);
    }
    if (summary.heavyRainWatchActive) {
      precipHazardParts.push(`Heavy Rain (${rawRainRateInHr.toFixed(2)} in/hr)`);
    } else if (isActivePrecipCondition) {
      precipHazardParts.push(
        `${precipTypeLabel} (${rawRainRateInHr.toFixed(2)} in/hr, Today ${resolvedTodayRainIn.toFixed(2)} in)`
      );
    } else if (
      phaseAnalysis.activePhase === PrecipitationPhase.FREEZING_RAIN ||
      phaseAnalysis.isFreezingPotential ||
      phaseAnalysis.isWintryPotential
    ) {
      precipHazardParts.push(phaseAnalysis.potentialPhaseLabel);
    }
    if (lakeEffectSnowActive) {
      precipHazardParts.push('Lake-Effect Snow Risk');
    }
    if (phaseAnalysis.surfaceHazard === SurfaceHazardRisk.BLACK_ICE) {
      precipHazardParts.push('Black Ice Risk');
    } else if (phaseAnalysis.surfaceHazard === SurfaceHazardRisk.FROST) {
      precipHazardParts.push('Frost Advisory');
    }
    if (phaseAnalysis.isActiveFog) {
      precipHazardParts.push(`Active Fog (Spread ${phaseAnalysis.dewPointSpreadF.toFixed(1)}°F)`);
    }
    if (phaseAnalysis.valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE) {
      precipHazardParts.push(phaseAnalysis.valleyColdPoolBadgeLabel ?? 'Valley Cold Pool');
    }
    if (precipHazardParts.length > 0) {
      marqueeSlots.push(`PRECIP / SURFACE HAZARD: ${precipHazardParts.join(' / ')}`);
    }

    // Final Slot (Always appended): LIVE current conditions
    const resolvedAvgMph = liveAvgWindMph ?? telemetry.windAvg1mMph;
    const resolvedDirDeg = liveWindDirectionDeg ?? telemetry.windDirectionDeg;
    const resolved10mAvgMph =
      liveEst10mAvgWindMph ??
      estimateOpenTerrainWind(
        resolvedAvgMph,
        telemetry.windGustMph,
        resolvedDirDeg,
        openTerrainTrim,
        siteCalibration,
        true
      ).estSustainedMph;
    const resolvedFeelsF = liveFeelsLikeTempF ?? telemetry.airTempF;

    marqueeSlots.push(
      `LIVE: ${telemetry.airTempF.toFixed(1)}°F (Feels ${resolvedFeelsF.toFixed(1)}°F) • Wind ${formatWindValue(resolvedAvgMph, unit)} ${uLabel} ${degreesToCardinal(resolvedDirDeg)} (10m ${formatWindValue(resolved10mAvgMph, unit)}) • ${telemetry.pressureInHg.toFixed(2)} inHg`
    );

    return marqueeSlots.join(' • ');
  })();

  // Consistent reading velocity (~5 chars/sec) scaled smoothly across multi-slot chains
  const marqueeDurationSec = Math.max(16, Math.min(72, Math.round(fullMarqueeText.length * 0.2)));

  const toneClasses =
    level === StormConditionLevel.WARNING
      ? 'bg-rose-500/12 dark:bg-rose-950/60 border-rose-500/45 text-rose-950 dark:text-rose-100'
      : isBlueCyanPrecipBanner
      ? 'bg-sky-500/14 dark:bg-cyan-950/65 border-sky-500/45 text-sky-950 dark:text-cyan-50'
      : level === StormConditionLevel.WATCH
      ? 'bg-amber-500/12 dark:bg-amber-950/55 border-amber-500/45 text-amber-950 dark:text-amber-100'
      : level === StormConditionLevel.ADVISORY
      ? 'bg-indigo-500/12 dark:bg-indigo-950/55 border-indigo-500/45 text-indigo-950 dark:text-indigo-100'
      : 'bg-emerald-500/10 dark:bg-emerald-950/45 border-emerald-500/35 text-emerald-950 dark:text-emerald-100';

  const iconColor =
    level === StormConditionLevel.WARNING
      ? 'text-rose-600 dark:text-rose-400'
      : isBlueCyanPrecipBanner
      ? 'text-sky-600 dark:text-cyan-400'
      : level === StormConditionLevel.WATCH
      ? 'text-amber-600 dark:text-amber-400'
      : level === StormConditionLevel.ADVISORY
      ? 'text-indigo-600 dark:text-indigo-400'
      : 'text-emerald-600 dark:text-emerald-400';

  const Icon =
    level === StormConditionLevel.WARNING
      ? lightningTriggered
        ? CloudLightning
        : ShieldAlert
      : isBlueCyanPrecipBanner
      ? CloudRain
      : level === StormConditionLevel.WATCH
      ? AlertTriangle
      : level === StormConditionLevel.ADVISORY
      ? CloudFog
      : CheckCircle2;

  const wrapperClasses = pinned
    ? `w-full border-b transition-colors ${toneClasses} ${
        onOpenStormCenter ? 'cursor-pointer hover:brightness-105' : ''
      }`
    : `w-full rounded-2xl border px-4 py-3 transition-colors ${toneClasses} ${
        onOpenStormCenter ? 'cursor-pointer hover:brightness-105' : ''
      }`;

  return (
    <div
      onClick={onOpenStormCenter}
      role={onOpenStormCenter ? 'button' : undefined}
      tabIndex={onOpenStormCenter ? 0 : undefined}
      onKeyDown={
        onOpenStormCenter
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenStormCenter();
              }
            }
          : undefined
      }
      className={wrapperClasses}
      aria-label="Live weather status and alert banner"
    >
      <div className={pinned ? 'w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-2' : ''}>
        {/* Row 1: Icon + Specific Headline + Peak Wind */}
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} />
            <span className="text-xs sm:text-sm font-semibold tracking-tight truncate">
              {headline}
            </span>
            {isConfigured && (
              <span className="hidden sm:inline text-[11px] font-mono-tabular opacity-75 whitespace-nowrap shrink-0">
                · {summary.interval}
              </span>
            )}
          </div>

          {has30mThresholdGust && (
            <div className="flex items-center gap-2.5 text-[11px] font-mono-tabular shrink-0">
              <div className="flex items-center gap-1">
                <Wind className="w-3.5 h-3.5 opacity-75 shrink-0" />
                <span className="whitespace-nowrap">
                  {is10mAlertSource ? '10m Peak' : 'Raw Peak'}{' '}
                  {formatWindValue(active30mGustMph, unit)} {uLabel}{' '}
                  {degreesToCardinal(peak30mDirDeg)}
                  {peak30mTsMs != null && peak30mTsMs > 0
                    ? ` @ ${formatTimeHMS(peak30mTsMs, timezoneId)}`
                    : ''}
                </span>
              </div>
              <span className="hidden md:inline opacity-80 whitespace-nowrap">
                {is10mAlertSource
                  ? `(Raw ${formatWindValue(peak30mRawFor10mMph, unit)} ${uLabel})`
                  : `(10m ${formatWindValue(peak30m10mForRawMph, unit)} ${uLabel})`}
              </span>
            </div>
          )}
        </div>

        {/* Row 2: Continuous Horizontal Marquee Subtext with trailing " • " spacer */}
        <div className="mt-1 tempest-marquee-viewport">
          <div
            className="tempest-marquee-track text-[11.5px] opacity-90 leading-snug"
            style={{ '--marquee-duration': `${marqueeDurationSec}s` } as React.CSSProperties}
          >
            <span className="whitespace-nowrap pr-4">{fullMarqueeText} &nbsp;•&nbsp;</span>
            <span className="whitespace-nowrap pr-4" aria-hidden="true">
              {fullMarqueeText} &nbsp;•&nbsp;
            </span>
          </div>
        </div>

        {/* Row 3: Co-Active Hazard & Synoptic Status Pills underneath the marquee */}
        {coActivePills.length > 0 && (
          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
            {coActivePills.map((pill) => (
              <span
                key={pill.id}
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${pill.toneClass}`}
              >
                {pill.label}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
