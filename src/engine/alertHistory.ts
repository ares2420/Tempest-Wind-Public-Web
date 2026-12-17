import {
  FrontalRegime,
  InAppAlert,
  PrecipitationPhase,
  SiteCalibrationConfig,
  StormInterval,
  StormObservation,
  StormSystemLifecycleStage,
  WindAlertSource,
  WindUnit,
} from './types';
import { calibrateRainRate, estimateOpenTerrainWind } from './calibration';
import {
  analyzeFrontalBoundary,
  calculateDeltaTF,
  calculateDewPointF,
  calculateWetBulbTempF,
  classifyPrecipitationPhase,
  estimateSkyCover,
  evaluateApproachingSystem,
  evaluateDownslopeWarming,
  evaluateGustyConditions,
  evaluateSeaLakeBreeze,
  evaluateSevereConvectiveSignature,
  evaluateSquallLine,
  evaluateStormSystemLifecycle,
  evaluateTropicalRapidDeepeningWatch,
  evaluateValleyColdPoolStage,
  isFrontalPassageRegime,
  isValidBarometerInHg,
} from './meteorology';
import { degreesToCardinal, formatWindValue, windUnitLabel } from './units';
import { resolveAlertDedupCooldownMs, sanitizeAlertMessage } from '../services/storage';

export const ALERT_DEDUP_COOLDOWN_MS = 60 * 60_000; // Strict 60-minute deduplication per event type
export const MAX_PERSISTED_ALERTS = 200;

function formatPrecipLabel(
  phase: PrecipitationPhase,
  phaseLabel: string,
  potentialLabel: string
): string {
  switch (phase) {
    case PrecipitationPhase.RAIN:
      return 'Rain';
    case PrecipitationPhase.COLD_RAIN:
      return phaseLabel === 'Cold Rain / Brief Graupel'
        ? 'Cold Rain / Brief Graupel'
        : 'Cold Rain';
    case PrecipitationPhase.WINTRY_MIX:
      return 'Wintry Mix';
    case PrecipitationPhase.SLEET:
      return 'Sleet';
    case PrecipitationPhase.SNOW:
      return 'Snow';
    case PrecipitationPhase.FREEZING_RAIN:
      return 'Freezing Rain / Glaze';
    case PrecipitationPhase.DRY:
    default: {
      if (potentialLabel === 'Pure Rain') return 'Rain';
      if (potentialLabel === 'Snow / Freezing Profile') return 'Snow';
      if (potentialLabel === 'Wintry Mix / Sleet Risk') return 'Wintry Mix';
      return potentialLabel || 'Rain';
    }
  }
}

export interface BackfillAlertScanParams {
  observations24h: StormObservation[];
  siteCalibration: SiteCalibrationConfig;
  openTerrainTrim: number;
  rainCalibrationTrim: number;
  gustThresholdMph: number;
  windAlertSource?: WindAlertSource;
  lightningAlertDistanceMi: number;
  windUnit: WindUnit;
  latitudeDeg: number | null;
  longitudeDeg: number | null;
  elevationMeters: number | null;
  timezoneId: string;
  severeConvectiveRiskEnabled?: boolean;
  lookbackHours?: number;
}

/**
 * Chronologically scans backfilled obs_st REST observations from the last 12 hours
 * through the complete meteorological alert evaluator, enforcing a strict 60-minute
 * per-event-type deduplication cooldown.
 *
 * Evaluates all 15 alert types:
 * Active Precipitation, Heavy Rain Watch, Approaching System, Frontal Boundary Zone,
 * Cold Front Passage, Warm Front Passage, Occluded Front Passage, Dry Frontal Passage,
 * (plus general Frontal Passage), Squall Line / Gust Front, Low-Level Shear Watch,
 * Elevated Wind / Gust Watch, Gusty Conditions Watch, Active Fog Advisory,
 * Peak Gust Alert, and Lightning Proximity Alert.
 */
export function scanHistoricalAlertsFromObservations(
  params: BackfillAlertScanParams
): InAppAlert[] {
  const {
    observations24h,
    siteCalibration,
    openTerrainTrim,
    rainCalibrationTrim,
    gustThresholdMph,
    windAlertSource = WindAlertSource.ADJUSTED_10M,
    lightningAlertDistanceMi,
    windUnit,
    latitudeDeg,
    longitudeDeg,
    elevationMeters,
    timezoneId,
    severeConvectiveRiskEnabled = true,
    lookbackHours = 12,
  } = params;

  if (observations24h.length === 0) return [];

  const sorted = [...observations24h].sort((a, b) => a.timestampMs - b.timestampMs);
  const latestTs = sorted[sorted.length - 1].timestampMs;
  const scanStartMs = latestTs - lookbackHours * 3600_000;
  const uLabel = windUnitLabel(windUnit);

  const detected: InAppAlert[] = [];
  const lastTriggeredMs = new Map<string, number>();

  const emitEvent = (
    eventKey: string,
    level: InAppAlert['level'],
    title: string,
    message: string,
    timestampMs: number
  ) => {
    const prev = lastTriggeredMs.get(eventKey);
    const effectiveCooldownMs = resolveAlertDedupCooldownMs(eventKey, ALERT_DEDUP_COOLDOWN_MS);
    if (prev != null && timestampMs - prev < effectiveCooldownMs) return;
    lastTriggeredMs.set(eventKey, timestampMs);
    detected.push({
      id: `${eventKey}_${timestampMs}`,
      eventKey,
      source: 'backfill',
      level,
      title,
      message: sanitizeAlertMessage(title, message),
      timestampMs,
    });
  };

  // Sliding window indices for O(N) lookbacks (1h, 2h, 3h, 12h) and continuous overcast tracking
  let idx1h = 0;
  let idx2h = 0;
  let idx3h = 0;
  let idx12h = 0;
  let rainSum1h = 0;
  let rainSum2h = 0;
  let rainSum12h = 0;
  let lastRainTsMs: number | null = null;
  let overcastRunStartMs: number | null = null;
  let lastSynopticEvalMs = 0;

  for (let i = 0; i < sorted.length; i++) {
    const obs = sorted[i];
    const ts = obs.timestampMs;

    if (obs.rainIntervalIn > 0 || obs.rainRateInHr > 0.0005) {
      lastRainTsMs = ts;
    }

    // Advance sliding sums
    rainSum1h += obs.rainIntervalIn;
    rainSum2h += obs.rainIntervalIn;
    rainSum12h += obs.rainIntervalIn;
    while (idx1h < i && sorted[idx1h].timestampMs < ts - 3600_000) {
      rainSum1h = Math.max(0, rainSum1h - sorted[idx1h].rainIntervalIn);
      idx1h++;
    }
    while (idx2h < i && sorted[idx2h].timestampMs < ts - 2 * 3600_000) {
      rainSum2h = Math.max(0, rainSum2h - sorted[idx2h].rainIntervalIn);
      idx2h++;
    }
    while (idx3h < i && sorted[idx3h].timestampMs < ts - 3 * 3600_000) {
      idx3h++;
    }
    while (idx12h < i && sorted[idx12h].timestampMs < ts - 12 * 3600_000) {
      rainSum12h = Math.max(0, rainSum12h - sorted[idx12h].rainIntervalIn);
      idx12h++;
    }

    // Track continuous daytime overcast duration chronologically
    const sky = estimateSkyCover({
      solarRadiationWm2: obs.solarRadiationWm2 ?? 0,
      timestampMs: ts,
      latitudeDeg,
      longitudeDeg,
      timezoneId,
      elevationMeters,
    });
    if (!sky.isNight && sky.clearSkyRatio != null && sky.clearSkyRatio < 0.45) {
      if (overcastRunStartMs === null) overcastRunStartMs = ts;
    } else {
      overcastRunStartMs = null;
    }
    const overcastContinuousMinutes =
      overcastRunStartMs !== null ? (ts - overcastRunStartMs) / 60_000 : 0;

    // Only emit events inside the target 12-hour lookback window
    if (ts < scanStartMs) continue;

    // 1h and 3h pressure / temperature / dew point references
    const ref1h = sorted[idx1h];
    const ref3h = sorted[idx3h];

    const pDelta1h =
      isValidBarometerInHg(obs.pressureInHg) && ref1h && isValidBarometerInHg(ref1h.pressureInHg)
        ? obs.pressureInHg - ref1h.pressureInHg
        : 0;
    const pDelta3h =
      isValidBarometerInHg(obs.pressureInHg) && ref3h && isValidBarometerInHg(ref3h.pressureInHg)
        ? obs.pressureInHg - ref3h.pressureInHg
        : 0;
    const pDelta3hStr = `${pDelta3h >= 0 ? '+' : ''}${pDelta3h.toFixed(2)}`;

    const airTempF = obs.airTempF ?? 65.0;
    const rhPct = obs.relativeHumidityPct ?? 50;
    const dewPointF = obs.dewPointF ?? calculateDewPointF(airTempF, rhPct);
    const wetBulbTempF =
      obs.wetBulbTempF ?? calculateWetBulbTempF(airTempF, rhPct, obs.stationPressureMb);
    const deltaTF = obs.deltaTF ?? calculateDeltaTF(airTempF, wetBulbTempF);
    const spreadF = Math.max(0, airTempF - dewPointF);
    const cloudBaseFt = Math.max(0, Math.round((spreadF / 4.4) * 1000));

    const dpDelta1h =
      ref1h && ref1h.dewPointF != null ? dewPointF - ref1h.dewPointF : 0;
    const dpDelta3h =
      ref3h && ref3h.dewPointF != null ? dewPointF - ref3h.dewPointF : 0;
    const tempDelta3h =
      ref3h && ref3h.airTempF != null ? airTempF - ref3h.airTempF : 0;

    const estOpen = estimateOpenTerrainWind(
      obs.avgMph,
      obs.gustMph,
      obs.directionDeg,
      openTerrainTrim,
      siteCalibration,
      true
    );

    const isRainingNow = obs.rainRateInHr > 0.0005 || obs.rainIntervalIn > 0;
    const isHeavyRain = obs.rainRateInHr >= 0.25 || rainSum1h >= 0.40;
    const calRate = calibrateRainRate(obs.rainRateInHr, rainCalibrationTrim);

    // 1. Peak Gust Alert (evaluates 10m Adjusted Gust by default or Raw Sensor when selected)
    const use10mSource = windAlertSource !== WindAlertSource.RAW_SENSOR;
    const primaryGustMph = use10mSource ? estOpen.estPeakGustMph : obs.gustMph;
    const isPeakGustAlert = primaryGustMph >= gustThresholdMph;
    const cardinal = degreesToCardinal(obs.directionDeg);
    const rawGustStr = `${formatWindValue(obs.gustMph, windUnit)} ${uLabel}`;
    const est10mGustStr = `${formatWindValue(estOpen.estPeakGustMph, windUnit)} ${uLabel}`;
    const threshStr = `${formatWindValue(gustThresholdMph, windUnit, 0)} ${uLabel}`;

    if (isPeakGustAlert) {
      const alertMsg = use10mSource
        ? `10m Peak Gust ${est10mGustStr} (Raw ${rawGustStr}) ${cardinal} exceeded ${threshStr} threshold.`
        : `Raw Peak Gust ${rawGustStr} (10m ${est10mGustStr}) ${cardinal} exceeded ${threshStr} threshold.`;
      emitEvent('gust_alert', 'warning', 'Peak Gust Alert', alertMsg, ts);
    }

    // 2. Elevated Wind / Gust Watch
    if (
      !isPeakGustAlert &&
      (primaryGustMph >= Math.max(12, gustThresholdMph * 0.8) ||
        (!use10mSource && estOpen.estPeakGustMph >= 20.0))
    ) {
      const watchMsg = use10mSource
        ? `10m Peak Gust ${est10mGustStr} (Raw ${rawGustStr}) ${cardinal} approaching ${threshStr} threshold.`
        : `Raw Peak Gust ${rawGustStr} (10m ${est10mGustStr}) ${cardinal} approaching ${threshStr} threshold.`;
      emitEvent('elevated_wind_watch', 'watch', 'Elevated Wind / Gust Watch', watchMsg, ts);
    }

    // 3. Lightning Proximity Alert
    if (
      obs.lightningCount > 0 &&
      obs.lightningAvgDistanceMi != null &&
      obs.lightningAvgDistanceMi > 0 &&
      obs.lightningAvgDistanceMi <= lightningAlertDistanceMi
    ) {
      emitEvent(
        'lightning_alert',
        'warning',
        'Lightning Proximity Alert',
        `${obs.lightningCount} strike${obs.lightningCount === 1 ? '' : 's'} detected at ${obs.lightningAvgDistanceMi.toFixed(1)} mi (alert radius ≤ ${lightningAlertDistanceMi.toFixed(0)} mi).`,
        ts
      );
    }

    // Evaluate phase & fog on every raining observation or every 5 minutes (and final observation)
    const shouldEvalSynoptic =
      i === sorted.length - 1 || ts - lastSynopticEvalMs >= 5 * 60_000 || isRainingNow;

    if (shouldEvalSynoptic) {
      const vcpEval = evaluateValleyColdPoolStage({
        siteCalibration,
        solarRadiationWm2: obs.solarRadiationWm2 ?? 0,
        sustainedWindMph: obs.avgMph,
        dewPointSpreadF: spreadF,
        isActiveHapticRain: isRainingNow,
      });

      const isColdAirAdvection =
        tempDelta3h <= -4.0 && obs.avgMph >= 8.0 && pDelta3h >= 0.03;

      const phase = classifyPrecipitationPhase({
        airTempF,
        wetBulbTempF,
        dewPointF,
        deltaTF,
        rainRateInHr: obs.rainRateInHr,
        dewPointDelta1HrF: dpDelta1h,
        dewPointDelta3HrF: dpDelta3h,
        tempDeltaF: tempDelta3h,
        tempDelta3HrF: tempDelta3h,
        windowLabel: '3h',
        solarRadiationWm2: obs.solarRadiationWm2 ?? 0,
        rainAccum12HrIn: rainSum12h,
        rawAvgWindMph: obs.avgMph,
        est10mAvgWindMph: estOpen.estSustainedMph,
        peakGustMph: Math.max(obs.gustMph, estOpen.estPeakGustMph),
        isHapticPrecipOnsetActive: isRainingNow,
        isDewPointSpreadNarrowing: spreadF <= 6.0 && dpDelta1h >= 1.5,
        isValleyColdPool: vcpEval.stage !== 'INACTIVE',
        isColdAirAdvection,
        windDirectionDeg: obs.directionDeg,
        pressureDelta3HrInHg: pDelta3h,
        pressureDelta1HrInHg: pDelta1h,
        relativeHumidityPct: rhPct,
        skyCover: sky,
        siteCalibration,
      });

      if (phase.lakeEffectSnowRisk && phase.lakeEffectSnowSummary) {
        emitEvent(
          'lake_effect_snow_band',
          'watch',
          '❄️ Lake-Effect Snow Band Risk',
          phase.lakeEffectSnowSummary,
          ts
        );
      }

      // 4. Heavy Rain Watch & 5. Active Precipitation
      if (isHeavyRain) {
        emitEvent(
          'heavy_rain_watch',
          'watch',
          'Heavy Rain Watch',
          `Rate ${obs.rainRateInHr.toFixed(2)} in/hr • Cal. ${calRate.toFixed(2)} in/hr • 1h ${rainSum1h.toFixed(2)} in • Pressure ${obs.pressureInHg.toFixed(2)} inHg (${pDelta3hStr} inHg/3h).`,
          ts
        );
      } else if (isRainingNow) {
        const pLabel = formatPrecipLabel(phase.activePhase, phase.label, phase.potentialPhaseLabel);
        emitEvent(
          'active_precipitation',
          'info',
          `Active Precipitation • ${pLabel}`,
          `Rate ${obs.rainRateInHr.toFixed(2)} in/hr • Cal. ${calRate.toFixed(2)} in/hr • Pressure ${obs.pressureInHg.toFixed(2)} inHg (${pDelta3hStr} inHg/3h).`,
          ts
        );
      }

      // 6. Active Fog Advisory (only when dry)
      if (!isRainingNow && phase.isActiveFog) {
        emitEvent(
          'active_fog_advisory',
          'info',
          'Active Fog Advisory',
          `Low visibility / ground fog risk (Spread ${phase.dewPointSpreadF.toFixed(1)}°F · ${phase.cloudBaseStatus} · ${obs.pressureInHg.toFixed(2)} inHg).`,
          ts
        );
      }
    }

    // Run multi-window synoptic / frontal / squall / gusty detectors every 5 minutes (and on final obs)
    if (i === sorted.length - 1 || ts - lastSynopticEvalMs >= 5 * 60_000) {
      lastSynopticEvalMs = ts;

      // Slice only the last 3 hours ending at obs[i] so each evaluation is fast O(window)
      const slice3h = sorted.slice(idx3h, i + 1);
      if (slice3h.length >= 6) {
        // 7. 4-Stage Storm System Lifecycle (Approaching System & Active System • Break in Precip)
        const hasMeasurableRain2Hr = rainSum2h >= 0.001;
        const minutesSinceLastRain =
          lastRainTsMs != null ? Math.max(0, (ts - lastRainTsMs) / 60_000) : null;

        const approaching = evaluateApproachingSystem({
          pressureInHg: obs.pressureInHg,
          pressureDelta3HrInHg: pDelta3h,
          pressureDelta1HrInHg: pDelta1h,
          dewPointSpreadF: spreadF,
          cloudBaseFt,
          overcastContinuousMinutes,
          skyCover: sky,
          timestampMs: ts,
          timezoneId,
          hasMeasurableRain2Hr,
        });

        const lifecycle = evaluateStormSystemLifecycle({
          liveRainRateInHr: obs.rainRateInHr,
          isLivePrecipOnset: false,
          rainAccum2HrIn: rainSum2h,
          minutesSinceLastRain,
          pressureInHg: obs.pressureInHg,
          pressureDelta3HrInHg: pDelta3h,
          pressureDelta1HrInHg: pDelta1h,
          dewPointSpreadF: spreadF,
          cloudBaseFt,
          overcastContinuousMinutes,
          skyCover: sky,
          approachingSystem: approaching,
        });

        if (lifecycle.stage === StormSystemLifecycleStage.ACTIVE_SYSTEM_BREAK) {
          emitEvent(
            'active_system_break',
            'watch',
            'Active System • Break in Precip',
            lifecycle.summary,
            ts
          );
        } else if (lifecycle.stage === StormSystemLifecycleStage.APPROACHING_SYSTEM) {
          emitEvent('approaching_system', 'watch', 'Approaching System', approaching.summary, ts);
        }

        // 8. Squall Line / Gust Front
        const squall = evaluateSquallLine({
          allObservations24h: slice3h,
          openTerrainTrim,
          siteCalibration,
          nowMs: ts,
        });
        if (squall.active) {
          emitEvent(
            'squall_line_gust_front',
            'warning',
            'Squall Line / Gust Front',
            squall.summary,
            ts
          );
        }

        // 9. Low-Level Shear Watch & 10. Gusty Conditions Watch
        const gusty = evaluateGustyConditions({
          allObservations24h: slice3h,
          openTerrainTrim,
          siteCalibration,
          windShift30mDeg: squall.windShift30mDeg,
          nowMs: ts,
        });
        if (gusty.lowLevelShearWatchActive) {
          emitEvent(
            'low_level_shear_watch',
            'warning',
            'Low-Level Shear Watch',
            gusty.summary,
            ts
          );
        } else if (gusty.active) {
          emitEvent(
            'gusty_conditions_watch',
            'watch',
            'Gusty Conditions Watch',
            gusty.summary,
            ts
          );
        }

        // 11–15. Frontal Boundary Zone, Cold Front, Warm Front, Occluded Front, Dry Front, Frontal Passage
        const isOvercastNow =
          overcastContinuousMinutes >= 15 ||
          (!sky.isNight && (sky.clearSkyRatio ?? 1) < 0.45);
        const isWetNow = isRainingNow || rainSum1h >= 0.01 || spreadF <= 4.0;
        const frontal = analyzeFrontalBoundary({
          windowObservations: slice3h,
          allObservations24h: slice3h,
          interval: StormInterval.THREE_HOURS,
          pressureDelta3HrInHg: pDelta3h,
          pressureDelta1HrInHg: pDelta1h,
          openTerrainTrim,
          siteCalibration,
          isOvercast: isOvercastNow,
          isWetConditions: isWetNow,
          skyCover: sky,
          currentPressureInHg: obs.pressureInHg,
          approachingSystem: approaching,
        });
        if (isFrontalPassageRegime(frontal.regime)) {
          emitEvent(
            `frontal_${frontal.regime.toLowerCase()}`,
            'watch',
            frontal.label,
            frontal.summary,
            ts
          );
        }

        // Severe Convective & Tornadic Risk (toggle-gated), Tropical / Rapid-Deepening Watch, Sea/Lake Breeze, Downslope Warming
        const closestStrike15m =
          obs.lightningCount > 0 && obs.lightningAvgDistanceMi != null && obs.lightningAvgDistanceMi > 0
            ? obs.lightningAvgDistanceMi
            : null;
        const severeConv = evaluateSevereConvectiveSignature({
          allObservations24h: slice3h,
          openTerrainTrim,
          siteCalibration,
          closestStrikeMi: closestStrike15m,
          nowMs: ts,
          enabled: severeConvectiveRiskEnabled,
        });
        if (severeConv.active) {
          emitEvent(
            'severe_convective_rotation',
            'warning',
            '⚠️ Elevated Tornadic Activity Risk — Check NWS',
            severeConv.summary,
            ts
          );
        }

        const tropical = evaluateTropicalRapidDeepeningWatch({
          pressureInHg: obs.pressureInHg,
          pressureDelta1HrInHg: pDelta1h,
          pressureDelta3HrInHg: pDelta3h,
          est10mPeakGustMph: Math.max(estOpen.estPeakGustMph, gusty.est10mPeakGustMph),
        });
        if (tropical.active) {
          emitEvent(
            'tropical_rapid_deepening_watch',
            tropical.severity === 'hurricane_gale' ? 'warning' : 'watch',
            'Tropical / Rapid-Deepening Watch',
            tropical.summary,
            ts
          );
        }

        const seaBreeze = evaluateSeaLakeBreeze({
          allObservations24h: slice3h,
          siteCalibration,
          openTerrainTrim,
          nowMs: ts,
        });
        if (seaBreeze.active) {
          emitEvent(
            'sea_lake_breeze_front',
            'watch',
            'Sea / Lake Breeze Front',
            seaBreeze.summary,
            ts
          );
        }

        const downslope = evaluateDownslopeWarming({
          allObservations24h: slice3h,
          siteCalibration,
          openTerrainTrim,
          nowMs: ts,
        });
        if (downslope.active) {
          emitEvent(
            'downslope_warming_foehn',
            'watch',
            'Downslope Warming (Foehn / Chinook)',
            downslope.summary,
            ts
          );
        }
      }
    }
  }

  return detected.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, MAX_PERSISTED_ALERTS);
}
