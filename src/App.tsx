import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bell, Moon, Sun, X } from 'lucide-react';
import {
  EMPTY_TELEMETRY,
  FeelsLikeMode,
  HistoryPoint,
  HistoryRange,
  InAppAlert,
  LightningStrikeEvent,
  LiveWindTick,
  RapidWindGustSpike,
  RollingWindWindow,
  StormInterval,
  StormObservation,
  StormSystemLifecycleStage,
  StreamStatus,
  TempestPreferences,
  UpperAirColumnData,
  ValleyColdPoolStage,
  WindAlertSource,
  WindSample,
  WindTelemetry,
  WindUnit,
} from './engine/types';
import {
  applyTrueNorthOffset,
  calibrateRainIncrementBase,
  calibrateRainRate,
  estimateOpenTerrainWind,
} from './engine/calibration';
import {
  buildStormSummary,
  calculateDeltaTF,
  calculateDewPointF,
  calculateThermalComfortIndex,
  calculateWetBulbTempF,
  classifyPrecipitationPhase,
  computeRolling1hPeakGust,
  computeTaperedValleyFeelsLikeOffsetF,
  computeWindDistribution,
  estimateSkyCover,
  evaluateValleyColdPoolStage,
  formatPrecipTypeBannerLabel,
  isFrontalPassageRegime,
  isValidBarometerInHg,
} from './engine/meteorology';
import {
  ALERT_DEDUP_COOLDOWN_MS,
  MAX_PERSISTED_ALERTS,
  scanHistoricalAlertsFromObservations,
} from './engine/alertHistory';
import {
  beaufortDescriptionForMph,
  degreesToCardinal,
  formatWindValue,
  windUnitLabel,
} from './engine/units';
import {
  aggregateHistoryPoints,
  extractReadableErrorMessage,
  rawStationPressureMbToInHg,
  sanitizePersonalAccessToken,
  stormObservationsToHistoryResult,
  weatherFlowClient,
  WeatherFlowSocketEvent,
} from './services/weatherFlow';
import {
  clearAlertHistoryStorage,
  clearStoredCredentials,
  inferAlertEventKey,
  loadAlertHistory,
  loadPreferences,
  mergeAndDeduplicateAlertLog,
  resolveAlertDedupCooldownMs,
  sanitizeAlertMessage,
  saveAlertHistory,
  savePreferences,
} from './services/storage';
import {
  playAlertChime,
  requestBrowserNotificationPermission,
  sendBrowserNotification,
} from './services/notifications';
import { fetchUpperAirColumn, getCachedUpperAirColumn } from './services/upperAir';
import { StormConditionStatusBanner } from './components/StormConditionStatusBanner';
import { DashboardScreen } from './components/DashboardScreen';
import { HistoryScreen } from './components/HistoryScreen';
import { StormCenterScreen } from './components/StormCenterScreen';
import { WindAlertsScreen } from './components/WindAlertsScreen';
import { SettingsScreen } from './components/SettingsScreen';

type AppTab = 'dashboard' | 'storm' | 'history' | 'alerts' | 'settings';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('dashboard');
  const [preferences, setPreferences] = useState<TempestPreferences>(() => loadPreferences());

  // Live telemetry state
  const [telemetry, setTelemetry] = useState<WindTelemetry>(EMPTY_TELEMETRY);
  const [liveTick, setLiveTick] = useState<LiveWindTick>({
    speedMph: 0,
    gustMph: 0,
    lullMph: 0,
    avg1mMph: 0,
    directionDeg: 0,
    beaufortDescription: 'Calm',
    lastUpdatedMs: 0,
  });
  const [recentSamples, setRecentSamples] = useState<WindSample[]>([]);
  const [observations24h, setObservations24h] = useState<StormObservation[]>([]);
  const [rapidWindSpikes, setRapidWindSpikes] = useState<RapidWindGustSpike[]>([]);
  const [recentStrikes, setRecentStrikes] = useState<LightningStrikeEvent[]>([]);
  const [lastPrecipOnsetMs, setLastPrecipOnsetMs] = useState<number | null>(null);
  const [streamStatus, setStreamStatus] = useState<StreamStatus>({ kind: 'unconfigured' });
  const [isStormLoading, setIsStormLoading] = useState(false);
  const [upperAirData, setUpperAirData] = useState<UpperAirColumnData | null>(() =>
    getCachedUpperAirColumn(
      preferences.stationConnection.latitudeDeg,
      preferences.stationConnection.longitudeDeg,
      true
    )
  );

  // Dashboard & Storm Center controls
  const [dashboardRoseWindow, setDashboardRoseWindow] = useState<RollingWindWindow>(
    RollingWindWindow.ONE_HOUR
  );
  const [stormInterval, setStormInterval] = useState<StormInterval>(StormInterval.ONE_HOUR);

  // Historical Charts state
  const [historyRange, setHistoryRange] = useState<HistoryRange>(HistoryRange.HOURS_24);
  const [customStartMs, setCustomStartMs] = useState<number>(() => Date.now() - 48 * 3600_000);
  const [customEndMs, setCustomEndMs] = useState<number>(() => Date.now());
  const [historyChartPoints, setHistoryChartPoints] = useState<HistoryPoint[]>([]);
  const [historyRawPoints, setHistoryRawPoints] = useState<HistoryPoint[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // In-app alert banners & station-keyed persisted alert log (newest 200 events, 60-min dedup)
  const [alerts, setAlerts] = useState<InAppAlert[]>([]);
  const [alertHistory, setAlertHistory] = useState<InAppAlert[]>(() =>
    loadAlertHistory(
      preferences.stationConnection.stationId ?? preferences.stationConnection.deviceId
    )
  );
  const alertCooldownRef = useRef<Record<string, number>>({});
  const alertLogClearedAtMsRef = useRef<number | null>(null);
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;
  const historyRangeRef = useRef(historyRange);
  historyRangeRef.current = historyRange;
  const activeAlertStationKey =
    preferences.stationConnection.stationId ?? preferences.stationConnection.deviceId;
  const activeAlertStationKeyRef = useRef(activeAlertStationKey);
  activeAlertStationKeyRef.current = activeAlertStationKey;

  // Sync dark/light class on <html> and persist preferences to localStorage
  useEffect(() => {
    const root = document.documentElement;
    if (preferences.darkModeEnabled) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    savePreferences(preferences);
  }, [preferences]);

  // Fetch & cache Open-Meteo 850/925 hPa upper-air column temperatures & freezing level for active station GPS
  useEffect(() => {
    const lat = preferences.stationConnection.latitudeDeg;
    const lon = preferences.stationConnection.longitudeDeg;
    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      setUpperAirData(null);
      return;
    }

    let cancelled = false;
    const cached = getCachedUpperAirColumn(lat, lon, true);
    if (cached) {
      setUpperAirData(cached);
    }

    const loadUpperAir = async (force = false) => {
      const data = await fetchUpperAirColumn(lat, lon, force);
      if (!cancelled && data) {
        setUpperAirData(data);
      }
    };

    void loadUpperAir(false);
    const intervalId = window.setInterval(() => {
      void loadUpperAir(true);
    }, 20 * 60 * 1000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [preferences.stationConnection.latitudeDeg, preferences.stationConnection.longitudeDeg]);

  // Reload station-specific alert log from localStorage whenever the connected Station ID changes
  useEffect(() => {
    alertLogClearedAtMsRef.current = null;
    const loaded = loadAlertHistory(activeAlertStationKey);
    setAlertHistory(loaded);
    const nextCooldowns: Record<string, number> = {};
    for (const item of loaded) {
      const key = inferAlertEventKey(item);
      if ((nextCooldowns[key] ?? 0) < item.timestampMs) {
        nextCooldowns[key] = item.timestampMs;
      }
    }
    alertCooldownRef.current = nextCooldowns;
  }, [activeAlertStationKey]);

  // Persist alert log to localStorage keyed by connected Station ID
  useEffect(() => {
    if (activeAlertStationKey != null) {
      saveAlertHistory(activeAlertStationKey, alertHistory);
    }
  }, [activeAlertStationKey, alertHistory]);

  const updatePreferences = useCallback(
    (updater: (prev: TempestPreferences) => TempestPreferences) => {
      setPreferences((prev) => updater(prev));
    },
    []
  );

  const pushAlert = useCallback(
    (
      key: string,
      level: InAppAlert['level'],
      title: string,
      message: string,
      cooldownMs = ALERT_DEDUP_COOLDOWN_MS
    ) => {
      const now = Date.now();
      const effectiveCooldownMs = resolveAlertDedupCooldownMs(key, cooldownMs);
      const last = alertCooldownRef.current[key] ?? 0;
      if (effectiveCooldownMs > 0 && now - last < effectiveCooldownMs) return;
      alertCooldownRef.current[key] = now;

      const id = `${key}_${now}`;
      const cleanMessage = sanitizeAlertMessage(title, message);
      const newAlert: InAppAlert = {
        id,
        eventKey: key,
        source: 'live',
        level,
        title,
        message: cleanMessage,
        timestampMs: now,
      };
      setAlerts((prev) => [newAlert, ...prev].slice(0, 3));
      setAlertHistory((prev) =>
        mergeAndDeduplicateAlertLog(
          prev,
          [newAlert],
          cooldownMs === 0 ? 0 : ALERT_DEDUP_COOLDOWN_MS,
          MAX_PERSISTED_ALERTS
        )
      );

      if (prefsRef.current.alertsEnabled || key === 'test_alert') {
        playAlertChime(level);
      }

      sendBrowserNotification({
        title,
        body: cleanMessage,
        tag: key,
        cooldownMs: effectiveCooldownMs,
        enabled: prefsRef.current.browserNotificationsEnabled,
      });
    },
    []
  );

  const dismissAlert = useCallback((id: string) => {
    setAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  // Re-compute today's raw & calibrated rain strictly from physical haptic obs_st[12] & obs_st[18]
  // (never NearCast obs_st[19] / obs_st[20] or nc_rain). Aligns to station timezone when known.
  const stationTimezoneId = preferences.stationConnection.timezoneId;
  const { todayRawRainIn, todayCalibratedRainBaseIn } = useMemo(() => {
    const getLocalDateKey = (ms: number): string => {
      if (stationTimezoneId) {
        try {
          return new Intl.DateTimeFormat('en-CA', {
            timeZone: stationTimezoneId,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date(ms));
        } catch {
          // Fall back to browser local calendar date
        }
      }
      const d = new Date(ms);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    const todayKey = getLocalDateKey(Date.now());
    let sum12TodayIn = 0;
    let calBase12TodayIn = 0;
    let latestIdx18TodayIn: number | null = null;
    let trailing12AfterIdx18In = 0;

    for (const obs of observations24h) {
      if (getLocalDateKey(obs.timestampMs) !== todayKey) continue;
      sum12TodayIn += obs.rainIntervalIn;
      calBase12TodayIn += calibrateRainIncrementBase(obs.rainIntervalIn, obs.rainRateInHr);

      if (obs.localDayRainIn != null && Number.isFinite(obs.localDayRainIn) && obs.localDayRainIn >= 0) {
        latestIdx18TodayIn = obs.localDayRainIn;
        trailing12AfterIdx18In = 0;
      } else if (latestIdx18TodayIn != null) {
        trailing12AfterIdx18In += obs.rainIntervalIn;
      }
    }

    // Prefer unadjusted physical haptic obs_st[18] (Local Day Rain Accumulation, mm ÷ 25.4) when populated,
    // falling back to the exact sum of obs_st[12] since local midnight if obs_st[18] is absent or zero-unpopulated.
    const idx18CandidateIn =
      latestIdx18TodayIn != null ? latestIdx18TodayIn + trailing12AfterIdx18In : null;
    const raw =
      idx18CandidateIn != null && (idx18CandidateIn > 0 || sum12TodayIn === 0)
        ? idx18CandidateIn
        : sum12TodayIn;

    // Apply user rain calibration strictly to true raw physical haptic increments (base 1.00x)
    const calBase =
      calBase12TodayIn > 0 && Math.abs(calBase12TodayIn - raw) <= 0.005 ? calBase12TodayIn : raw;

    return { todayRawRainIn: raw, todayCalibratedRainBaseIn: calBase };
  }, [observations24h, stationTimezoneId]);

  // Keep telemetry.rainTodayIn synchronized with raw physical haptic obs_st[18] / obs_st[12] total
  useEffect(() => {
    if (observations24h.length > 0) {
      setTelemetry((prev) =>
        Math.abs(prev.rainTodayIn - todayRawRainIn) > 0.0001
          ? { ...prev, rainTodayIn: todayRawRainIn }
          : prev
      );
    }
  }, [todayRawRainIn, observations24h.length]);

  const token = sanitizePersonalAccessToken(preferences.personalAccessToken);
  const stationId = preferences.stationConnection.stationId;
  const deviceId = preferences.stationConnection.deviceId;
  const elevationMeters =
    preferences.stationConnection.elevationMeters ??
    preferences.siteCalibration.stationElevationMeters ??
    null;
  const isConfigured = Boolean(token && deviceId);

  // Keep raw barometer sea-level reduction synchronized with discovered station elevation
  const prevElevationRef = useRef<number | null>(elevationMeters);
  useEffect(() => {
    weatherFlowClient.setStationElevationMeters(elevationMeters);
    if (elevationMeters !== prevElevationRef.current) {
      prevElevationRef.current = elevationMeters;
      const toC = (f: number | null) => (f != null ? (f - 32) * (5 / 9) : null);

      setObservations24h((prev) =>
        prev.length > 0
          ? prev.map((o) => ({
              ...o,
              pressureInHg: rawStationPressureMbToInHg(
                o.stationPressureMb,
                elevationMeters,
                toC(o.airTempF)
              ),
            }))
          : prev
      );

      setHistoryRawPoints((prev) => {
        if (prev.length === 0) return prev;
        const updatedRaw = prev.map((pt) =>
          pt.stationPressureMb != null
            ? {
                ...pt,
                pressureInHg: rawStationPressureMbToInHg(
                  pt.stationPressureMb,
                  elevationMeters,
                  toC(pt.airTempF ?? null)
                ),
              }
            : pt
        );
        const spanHours =
          updatedRaw.length >= 2
            ? Math.max(
                1,
                (updatedRaw[updatedRaw.length - 1].timestampMs - updatedRaw[0].timestampMs) /
                  3600_000
              )
            : 24;
        const targetBuckets =
          spanHours <= 36 ? 24 : spanHours <= 7 * 24 ? 28 : spanHours <= 31 * 24 ? 36 : 48;
        setHistoryChartPoints(aggregateHistoryPoints(updatedRaw, targetBuckets));
        return updatedRaw;
      });

      setTelemetry((prev) =>
        prev.isVerifiedLive && prev.stationPressureMb >= 700
          ? {
              ...prev,
              pressureInHg: rawStationPressureMbToInHg(
                prev.stationPressureMb,
                elevationMeters,
                (prev.airTempF - 32) * (5 / 9)
              ),
            }
          : prev
      );
    }
  }, [elevationMeters]);

  // If a connected station has missing elevation metadata (e.g., from an older localStorage session),
  // resolve its real elevation from the user's own WeatherFlow /stations metadata for accurate sea-level pressure.
  const elevationLookupAttemptedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isConfigured || !deviceId || elevationMeters != null) return;
    const lookupKey = `${token.slice(0, 8)}_${deviceId}`;
    if (elevationLookupAttemptedRef.current === lookupKey) return;
    elevationLookupAttemptedRef.current = lookupKey;

    let cancelled = false;
    weatherFlowClient
      .discoverStations(token)
      .then((stations) => {
        if (cancelled || stations.length === 0) return;
        const match =
          stations.find((s) => s.deviceId === deviceId) ??
          (stationId != null ? stations.find((s) => s.stationId === stationId) : undefined) ??
          stations[0];
        if (!match || match.elevationMeters == null) return;

        updatePreferences((prev) => ({
          ...prev,
          stationConnection: {
            ...prev.stationConnection,
            stationId: prev.stationConnection.stationId ?? match.stationId,
            stationName: prev.stationConnection.stationName || match.stationName,
            latitudeDeg: prev.stationConnection.latitudeDeg ?? match.latitudeDeg,
            longitudeDeg: prev.stationConnection.longitudeDeg ?? match.longitudeDeg,
            elevationMeters: prev.stationConnection.elevationMeters ?? match.elevationMeters,
            sensorAglMeters: prev.stationConnection.sensorAglMeters ?? match.sensorAglMeters,
            timezoneId: prev.stationConnection.timezoneId || match.timezoneId,
          },
          siteCalibration: {
            ...prev.siteCalibration,
            stationElevationMeters:
              prev.siteCalibration.stationElevationMeters ?? match.elevationMeters,
          },
        }));
      })
      .catch(() => {
        // Non-fatal; station pressure remains usable even if metadata call fails
      });

    return () => {
      cancelled = true;
    };
  }, [isConfigured, token, deviceId, stationId, elevationMeters, updatePreferences]);

  // Immediately rotate cached/live wind directions when user adjusts True North Offset in Settings
  const prevTrueNorthOffsetRef = useRef(preferences.siteCalibration.trueNorthOffsetDeg);
  useEffect(() => {
    const nextOffset = preferences.siteCalibration.trueNorthOffsetDeg;
    const delta = nextOffset - prevTrueNorthOffsetRef.current;
    if (delta === 0) return;
    prevTrueNorthOffsetRef.current = nextOffset;
    const shiftDeg = (deg: number) => (((deg + delta) % 360) + 360) % 360;

    setLiveTick((prev) =>
      prev.lastUpdatedMs > 0
        ? {
            ...prev,
            directionDeg: shiftDeg(prev.directionDeg),
            peakGustDirectionDeg:
              prev.peakGustDirectionDeg != null
                ? shiftDeg(prev.peakGustDirectionDeg)
                : prev.peakGustDirectionDeg,
          }
        : prev
    );
    setTelemetry((prev) =>
      prev.isVerifiedLive ? { ...prev, windDirectionDeg: shiftDeg(prev.windDirectionDeg) } : prev
    );
    setRecentSamples((prev) =>
      prev.length > 0 ? prev.map((s) => ({ ...s, directionDeg: shiftDeg(s.directionDeg) })) : prev
    );
    setObservations24h((prev) =>
      prev.length > 0 ? prev.map((o) => ({ ...o, directionDeg: shiftDeg(o.directionDeg) })) : prev
    );
    setRapidWindSpikes((prev) =>
      prev.length > 0 ? prev.map((s) => ({ ...s, directionDeg: shiftDeg(s.directionDeg) })) : prev
    );
  }, [preferences.siteCalibration.trueNorthOffsetDeg]);

  // Reusable full 24h raw device obs_st REST backfill (called on page load, browser refresh,
  // station connect, periodic sync, and Storm Center rolling timeframe switches)
  const hydrateDevice24h = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isConfigured || !deviceId) return;
      if (!options?.silent) {
        setIsStormLoading(true);
      }

      try {
        const p = prefsRef.current;
        const resolvedElev =
          p.stationConnection.elevationMeters ?? p.siteCalibration.stationElevationMeters ?? null;
        const obs24 = await weatherFlowClient.fetchStormWindowObservations({
          token,
          hours: 24,
          deviceId,
          elevationMeters: resolvedElev,
          siteCalibration: p.siteCalibration,
        });

        if (obs24.length > 0) {
          setObservations24h(obs24);
          setRecentSamples(
            obs24.slice(-24).map((o) => ({
              timestampMs: o.timestampMs,
              sustainedMph: o.avgMph,
              gustMph: o.gustMph,
              lullMph: o.lullMph,
              directionDeg: o.directionDeg,
            }))
          );

          // Immediately populate 24h History & Trends charts from the REST backfill on load/refresh
          if (historyRangeRef.current === HistoryRange.HOURS_24) {
            const hist24 = stormObservationsToHistoryResult(obs24);
            setHistoryChartPoints(hist24.chartPoints);
            setHistoryRawPoints(hist24.rawPoints);
            setHistoryError(null);
          }

          // Retroactive 12-hour chronological alert scan on connect, load/refresh & REST backfill
          const scannedAlerts = scanHistoricalAlertsFromObservations({
            observations24h: obs24,
            siteCalibration: p.siteCalibration,
            openTerrainTrim: p.openTerrainTrim,
            rainCalibrationTrim: p.rainCalibrationTrim,
            gustThresholdMph: p.gustThresholdMph,
            windAlertSource: p.windAlertSource,
            lightningAlertDistanceMi: p.lightningAlertDistanceMi,
            windUnit: p.windUnit,
            latitudeDeg: p.stationConnection.latitudeDeg,
            longitudeDeg: p.stationConnection.longitudeDeg,
            elevationMeters: resolvedElev,
            timezoneId: p.stationConnection.timezoneId,
            severeConvectiveRiskEnabled: p.severeConvectiveRiskEnabled,
            lookbackHours: 12,
          });
          const clearedAt = alertLogClearedAtMsRef.current;
          const eligibleScanned =
            clearedAt != null
              ? scannedAlerts.filter((a) => a.timestampMs > clearedAt)
              : scannedAlerts;

          if (eligibleScanned.length > 0) {
            for (const item of eligibleScanned) {
              const key = inferAlertEventKey(item);
              if ((alertCooldownRef.current[key] ?? 0) < item.timestampMs) {
                alertCooldownRef.current[key] = item.timestampMs;
              }
            }
            setAlertHistory((prev) => {
              const merged = mergeAndDeduplicateAlertLog(
                prev,
                eligibleScanned,
                ALERT_DEDUP_COOLDOWN_MS,
                MAX_PERSISTED_ALERTS
              );
              const stationKey = activeAlertStationKeyRef.current;
              if (stationKey != null) {
                saveAlertHistory(stationKey, merged);
              }
              return merged;
            });
          }

          const latestObs = obs24[obs24.length - 1];
          if (latestObs) {
            const airTempF = latestObs.airTempF ?? 65.0;
            const humidityPct = latestObs.relativeHumidityPct ?? 50;
            const dewPointF = latestObs.dewPointF ?? calculateDewPointF(airTempF, humidityPct);
            const wetBulbTempF =
              latestObs.wetBulbTempF ??
              calculateWetBulbTempF(airTempF, humidityPct, latestObs.stationPressureMb);
            const deltaTF = latestObs.deltaTF ?? calculateDeltaTF(airTempF, wetBulbTempF);
            const solarWm2 = latestObs.solarRadiationWm2 ?? 0;

            const estOpen = estimateOpenTerrainWind(
              latestObs.avgMph,
              latestObs.gustMph,
              latestObs.directionDeg,
              p.openTerrainTrim,
              p.siteCalibration,
              true
            ).estSustainedMph;

            const vcpEval = evaluateValleyColdPoolStage({
              siteCalibration: p.siteCalibration,
              solarRadiationWm2: solarWm2,
              sustainedWindMph: latestObs.avgMph,
              dewPointSpreadF: Math.max(0, airTempF - dewPointF),
              isActiveHapticRain: latestObs.rainRateInHr >= 0.008,
            });
            const taperedValleyOffsetF = computeTaperedValleyFeelsLikeOffsetF({
              siteCalibration: p.siteCalibration,
              solarRadiationWm2: solarWm2,
              sustainedWindMph: latestObs.avgMph,
              isActiveHapticRain: latestObs.rainRateInHr >= 0.008,
            });

            const feelsLikeF = calculateThermalComfortIndex({
              airTempF,
              windSpeedMph: latestObs.avgMph,
              relativeHumidityPct: humidityPct,
              openTerrainWindMph: estOpen,
              solarRadiationWm2: solarWm2,
              isValleyColdPool: vcpEval.stage !== ValleyColdPoolStage.INACTIVE,
              valleyColdPoolOffsetF: taperedValleyOffsetF,
              feelsLikeMode: p.feelsLikeMode,
            }).indexTempF;

            // Compute 3-hour barometric trend strictly from raw obs_st[6]
            const threeHrCutoff = latestObs.timestampMs - 3 * 3600_000;
            const ref3h = obs24.find(
              (o) => o.timestampMs >= threeHrCutoff - 15 * 60_000 && isValidBarometerInHg(o.pressureInHg)
            );
            const pDelta = ref3h ? latestObs.pressureInHg - ref3h.pressureInHg : 0;
            const pressureTrend = pDelta <= -0.04 ? 'falling' : pDelta >= 0.04 ? 'rising' : 'steady';

            setTelemetry((prev) => ({
              ...prev,
              stationName: p.stationConnection.stationName || prev.stationName,
              windSpeedMph: latestObs.avgMph,
              windGustMph: latestObs.gustMph,
              windLullMph: latestObs.lullMph,
              windAvg1mMph: latestObs.avgMph,
              windDirectionDeg: latestObs.directionDeg,
              airTempF,
              feelsLikeF,
              dewPointF,
              relativeHumidityPct: humidityPct,
              stationPressureMb: latestObs.stationPressureMb,
              wetBulbTempF,
              deltaTF,
              pressureInHg: latestObs.pressureInHg,
              pressureTrend,
              uvIndex: latestObs.uvIndex ?? prev.uvIndex,
              solarRadiationWm2: solarWm2,
              illuminanceLux: latestObs.illuminanceLux ?? 0,
              batteryVolts: latestObs.batteryVolts ?? prev.batteryVolts,
              lastUpdatedMs: latestObs.timestampMs,
              isVerifiedLive: true,
            }));

            setLiveTick((prev) =>
              prev.lastUpdatedMs >= latestObs.timestampMs
                ? prev
                : {
                    speedMph: latestObs.avgMph,
                    gustMph: latestObs.gustMph,
                    lullMph: latestObs.lullMph,
                    avg1mMph: latestObs.avgMph,
                    directionDeg: latestObs.directionDeg,
                    peakGustDirectionDeg: latestObs.directionDeg,
                    peakGustTimestampMs: latestObs.timestampMs,
                    beaufortDescription: beaufortDescriptionForMph(latestObs.avgMph),
                    lastUpdatedMs: latestObs.timestampMs,
                  }
            );
          }
        }
      } catch (err) {
        if (!options?.silent) {
          setStreamStatus({
            kind: 'error',
            message: extractReadableErrorMessage(err),
          });
        }
      } finally {
        if (!options?.silent) {
          setIsStormLoading(false);
        }
      }
    },
    [isConfigured, token, deviceId]
  );

  // Hydrate initial 24h raw device obs_st observations + connect live WebSocket (zero NearCast / station endpoints)
  useEffect(() => {
    if (!isConfigured || !deviceId) {
      setStreamStatus({ kind: 'unconfigured' });
      weatherFlowClient.resetStationCalibration();
      return;
    }

    let cancelled = false;
    setTelemetry(EMPTY_TELEMETRY);
    setObservations24h([]);
    setRapidWindSpikes([]);
    setRecentSamples([]);
    setRecentStrikes([]);
    setHistoryChartPoints([]);
    setHistoryRawPoints([]);
    setLiveTick({
      speedMph: 0,
      gustMph: 0,
      lullMph: 0,
      avg1mMph: 0,
      directionDeg: 0,
      beaufortDescription: 'Calm',
      lastUpdatedMs: 0,
    });
    setStreamStatus({ kind: 'connecting' });

    hydrateDevice24h();
    const pollInterval = setInterval(() => hydrateDevice24h({ silent: true }), 5 * 60_000);

    const handleSocketEvent = (event: WeatherFlowSocketEvent) => {
      if (cancelled) return;
      const p = prefsRef.current;

      switch (event.type) {
        case 'connected':
          setStreamStatus({ kind: 'connected' });
          break;

        case 'disconnected':
          setStreamStatus((prev) => {
            if (event.reason.toLowerCase().includes('unauthorized')) {
              return { kind: 'error', message: event.reason };
            }
            const nextAttempt = prev.kind === 'reconnecting' ? prev.attempt + 1 : 1;
            return { kind: 'reconnecting', attempt: nextAttempt };
          });
          break;

        case 'rapid_wind': {
          const correctedDir = applyTrueNorthOffset(p.siteCalibration, event.directionDeg);
          const speed = event.speedMph;

          setLiveTick((prev) => {
            const isNewPeak = speed >= prev.gustMph || !prev.peakGustTimestampMs;
            const nextGust = Math.max(prev.gustMph, speed);
            return {
              ...prev,
              speedMph: speed,
              gustMph: nextGust,
              directionDeg: correctedDir,
              peakGustDirectionDeg: isNewPeak ? correctedDir : prev.peakGustDirectionDeg,
              peakGustTimestampMs: isNewPeak ? event.timestampMs : prev.peakGustTimestampMs,
              beaufortDescription: beaufortDescriptionForMph(speed),
              lastUpdatedMs: event.timestampMs,
            };
          });

          if (speed >= 5) {
            setRapidWindSpikes((prev) => {
              const cutoff = Date.now() - 24 * 3600_000;
              const pruned = prev.filter((s) => s.timestampMs >= cutoff);
              const bucketId = Math.floor(event.timestampMs / 15_000);
              const last = pruned[pruned.length - 1];
              const spike: RapidWindGustSpike = {
                timestampMs: event.timestampMs,
                gustMph: speed,
                avgMph: speed,
                directionDeg: correctedDir,
              };
              if (last && Math.floor(last.timestampMs / 15_000) === bucketId) {
                if (speed >= last.gustMph) {
                  return [...pruned.slice(0, -1), spike];
                }
                return pruned;
              }
              return [...pruned.slice(-499), spike];
            });
          }

          setRecentSamples((prev) => {
            const next: WindSample = {
              timestampMs: event.timestampMs,
              sustainedMph: speed,
              gustMph: speed,
              lullMph: speed,
              directionDeg: correctedDir,
            };
            return [...prev.slice(-29), next];
          });

          const estRapid = estimateOpenTerrainWind(
            speed,
            speed,
            correctedDir,
            p.openTerrainTrim,
            p.siteCalibration,
            true
          );
          const use10mSource = p.windAlertSource !== WindAlertSource.RAW_SENSOR;
          const primaryRapidGustMph = use10mSource ? estRapid.estPeakGustMph : speed;
          if (p.alertsEnabled && primaryRapidGustMph >= p.gustThresholdMph) {
            const uLabel = windUnitLabel(p.windUnit);
            const cardinal = degreesToCardinal(correctedDir);
            const rawStr = `${formatWindValue(speed, p.windUnit)} ${uLabel}`;
            const est10mStr = `${formatWindValue(estRapid.estPeakGustMph, p.windUnit)} ${uLabel}`;
            const threshStr = `${formatWindValue(p.gustThresholdMph, p.windUnit, 0)} ${uLabel}`;
            const msg = use10mSource
              ? `10m Peak Gust ${est10mStr} (Raw ${rawStr}) ${cardinal} exceeded ${threshStr} threshold.`
              : `Raw Peak Gust ${rawStr} (10m ${est10mStr}) ${cardinal} exceeded ${threshStr} threshold.`;
            pushAlert('gust_alert', 'warning', 'Peak Gust Alert', msg, ALERT_DEDUP_COOLDOWN_MS);
          }
          break;
        }

        case 'obs_st': {
          const correctedDir = applyTrueNorthOffset(p.siteCalibration, event.windDirectionDeg);
          const dewPointF = calculateDewPointF(event.airTempF, event.humidityPct);
          const wetBulbTempF = calculateWetBulbTempF(
            event.airTempF,
            event.humidityPct,
            event.stationPressureMb
          );
          const deltaTF = calculateDeltaTF(event.airTempF, wetBulbTempF);
          const estOpenWind = estimateOpenTerrainWind(
            event.windAvgMph,
            event.windGustMph,
            correctedDir,
            p.openTerrainTrim,
            p.siteCalibration,
            true
          );
          const estOpen = estOpenWind.estSustainedMph;
          const vcpEval = evaluateValleyColdPoolStage({
            siteCalibration: p.siteCalibration,
            solarRadiationWm2: event.solarRadiationWm2,
            sustainedWindMph: event.windAvgMph,
            dewPointSpreadF: Math.max(0, event.airTempF - dewPointF),
            isActiveHapticRain: event.rainIntervalIn * 60 >= 0.008,
          });
          const taperedValleyOffsetF = computeTaperedValleyFeelsLikeOffsetF({
            siteCalibration: p.siteCalibration,
            solarRadiationWm2: event.solarRadiationWm2,
            sustainedWindMph: event.windAvgMph,
            isActiveHapticRain: event.rainIntervalIn * 60 >= 0.008,
          });
          const feelsLikeF = calculateThermalComfortIndex({
            airTempF: event.airTempF,
            windSpeedMph: event.windAvgMph,
            relativeHumidityPct: event.humidityPct,
            openTerrainWindMph: estOpen,
            solarRadiationWm2: event.solarRadiationWm2,
            isValleyColdPool: vcpEval.stage !== ValleyColdPoolStage.INACTIVE,
            valleyColdPoolOffsetF: taperedValleyOffsetF,
            feelsLikeMode: p.feelsLikeMode,
          }).indexTempF;

          setTelemetry((prev) => ({
            ...prev,
            windSpeedMph: event.windAvgMph,
            windGustMph: event.windGustMph,
            windLullMph: event.windLullMph,
            windAvg1mMph: event.windAvgMph,
            windDirectionDeg: correctedDir,
            airTempF: event.airTempF,
            feelsLikeF,
            dewPointF,
            relativeHumidityPct: event.humidityPct,
            stationPressureMb: event.stationPressureMb,
            wetBulbTempF,
            deltaTF,
            pressureInHg: event.isSeaLevelPressureCalibrated && isValidBarometerInHg(event.pressureInHg)
              ? event.pressureInHg
              : prev.pressureInHg,
            uvIndex: event.uvIndex,
            solarRadiationWm2: event.solarRadiationWm2,
            illuminanceLux: event.illuminanceLux,
            batteryVolts: event.batteryVolts,
            lastUpdatedMs: event.timestampMs,
            isVerifiedLive: true,
          }));

          setLiveTick((prev) => {
            const keepRapidPeakStamp =
              prev.peakGustTimestampMs != null &&
              event.timestampMs - prev.peakGustTimestampMs <= 65_000 &&
              prev.gustMph >= event.windGustMph - 0.25;
            return {
              ...prev,
              gustMph: event.windGustMph,
              lullMph: event.windLullMph,
              avg1mMph: event.windAvgMph,
              directionDeg: correctedDir,
              peakGustDirectionDeg: keepRapidPeakStamp
                ? prev.peakGustDirectionDeg ?? correctedDir
                : correctedDir,
              peakGustTimestampMs: keepRapidPeakStamp
                ? prev.peakGustTimestampMs
                : event.timestampMs,
              beaufortDescription: beaufortDescriptionForMph(prev.speedMph || event.windAvgMph),
              lastUpdatedMs: event.timestampMs,
            };
          });

          const newObs: StormObservation = {
            timestampMs: event.timestampMs,
            avgMph: event.windAvgMph,
            lullMph: event.windLullMph,
            gustMph: event.windGustMph,
            directionDeg: correctedDir,
            pressureInHg: event.pressureInHg,
            stationPressureMb: event.stationPressureMb,
            airTempF: event.airTempF,
            relativeHumidityPct: event.humidityPct,
            dewPointF,
            wetBulbTempF,
            deltaTF,
            solarRadiationWm2: event.solarRadiationWm2,
            illuminanceLux: event.illuminanceLux,
            rainIntervalIn: event.rainIntervalIn,
            localDayRainIn: event.localDayRainIn,
            rainRateInHr: event.rainIntervalIn * 60,
            lightningCount: event.lightningCount,
            lightningAvgDistanceMi: event.lightningAvgDistanceMi,
            isRawObsSt: true,
            isVerifiedLive: true,
          };

          setObservations24h((prev) => {
            const cutoff = Date.now() - 24 * 3600_000;
            const deduped = prev.filter(
              (o) => o.timestampMs >= cutoff && o.timestampMs !== newObs.timestampMs
            );
            deduped.push(newObs);
            deduped.sort((a, b) => a.timestampMs - b.timestampMs);
            return deduped;
          });

          const use10mSource = p.windAlertSource !== WindAlertSource.RAW_SENSOR;
          const primaryObsGustMph = use10mSource ? estOpenWind.estPeakGustMph : event.windGustMph;
          if (p.alertsEnabled && primaryObsGustMph >= p.gustThresholdMph) {
            const uLabel = windUnitLabel(p.windUnit);
            const cardinal = degreesToCardinal(correctedDir);
            const rawStr = `${formatWindValue(event.windGustMph, p.windUnit)} ${uLabel}`;
            const est10mStr = `${formatWindValue(estOpenWind.estPeakGustMph, p.windUnit)} ${uLabel}`;
            const threshStr = `${formatWindValue(p.gustThresholdMph, p.windUnit, 0)} ${uLabel}`;
            const msg = use10mSource
              ? `10m Peak Gust ${est10mStr} (Raw ${rawStr}) ${cardinal} exceeded ${threshStr} threshold.`
              : `Raw Peak Gust ${rawStr} (10m ${est10mStr}) ${cardinal} exceeded ${threshStr} threshold.`;
            pushAlert('gust_alert', 'warning', 'Peak Gust Alert', msg, ALERT_DEDUP_COOLDOWN_MS);
          }
          break;
        }

        case 'evt_precip': {
          setLastPrecipOnsetMs(event.timestampMs);
          if (p.alertsEnabled) {
            pushAlert(
              'active_precipitation',
              'info',
              'Active Precipitation • Rain',
              'Tempest haptic sensor detected precipitation onset at your station.',
              ALERT_DEDUP_COOLDOWN_MS
            );
          }
          break;
        }

        case 'evt_strike': {
          const strike: LightningStrikeEvent = {
            timestampMs: event.timestampMs,
            distanceMi: event.distanceMi,
            energy: event.energy,
          };
          setRecentStrikes((prev) => [...prev.slice(-49), strike]);
          if (p.alertsEnabled && event.distanceMi <= p.lightningAlertDistanceMi) {
            pushAlert(
              'lightning_alert',
              'warning',
              'Lightning Proximity Alert',
              `Strike confirmed ${event.distanceMi.toFixed(1)} miles away (alert radius ≤ ${p.lightningAlertDistanceMi.toFixed(0)} mi).`,
              ALERT_DEDUP_COOLDOWN_MS
            );
          }
          break;
        }
      }
    };

    const disconnect = weatherFlowClient.connectLiveStream({
      token,
      deviceId,
      onEvent: handleSocketEvent,
    });

    return () => {
      cancelled = true;
      clearInterval(pollInterval);
      disconnect();
    };
  }, [isConfigured, token, deviceId, pushAlert, hydrateDevice24h]);

  // Fetch Historical Charts whenever preset range changes, station connects, page refreshes, or custom range is applied
  const fetchHistory = useCallback(
    async (override?: { range?: HistoryRange; startMs?: number; endMs?: number }) => {
      if (!isConfigured || !deviceId) return;
      const targetRange = override?.range ?? historyRange;
      const targetStartMs = override?.startMs ?? customStartMs;
      const targetEndMs = override?.endMs ?? customEndMs;

      setIsHistoryLoading(true);
      setHistoryError(null);
      try {
        const p = prefsRef.current;
        const resolvedElev =
          p.stationConnection.elevationMeters ?? p.siteCalibration.stationElevationMeters ?? null;
        const res =
          targetRange === HistoryRange.CUSTOM
            ? await weatherFlowClient.fetchDeviceHistoryWindow({
                token,
                startEpochSec: Math.floor(targetStartMs / 1000),
                endEpochSec: Math.floor(targetEndMs / 1000),
                deviceId,
                elevationMeters: resolvedElev,
                siteCalibration: p.siteCalibration,
              })
            : await weatherFlowClient.fetchDeviceHistory({
                token,
                range: targetRange,
                deviceId,
                elevationMeters: resolvedElev,
                siteCalibration: p.siteCalibration,
              });
        setHistoryChartPoints(res.chartPoints);
        setHistoryRawPoints(res.rawPoints);
      } catch (err) {
        setHistoryError(extractReadableErrorMessage(err));
      } finally {
        setIsHistoryLoading(false);
      }
    },
    [isConfigured, token, deviceId, historyRange, customStartMs, customEndMs]
  );

  // Backfill History & Trends automatically on initial load/refresh and whenever timeframe switches
  useEffect(() => {
    if (!isConfigured) return;
    if (historyRange === HistoryRange.CUSTOM) return;
    fetchHistory({ range: historyRange });
  }, [isConfigured, historyRange, fetchHistory]);

  const handleSelectStormInterval = useCallback(
    (interval: StormInterval) => {
      setStormInterval(interval);
      // Immediately backfill fresh REST obs_st history for rolling Storm Center windows (1h/3h/6h/12h/24h)
      if (isConfigured) {
        hydrateDevice24h({ silent: observations24h.length > 0 });
      }
    },
    [isConfigured, hydrateDevice24h, observations24h.length]
  );

  const handleSelectDashboardRoseWindow = useCallback(
    (win: RollingWindWindow) => {
      setDashboardRoseWindow(win);
      if (isConfigured && observations24h.length === 0) {
        hydrateDevice24h();
      }
    },
    [isConfigured, hydrateDevice24h, observations24h.length]
  );

  const handleApplyCustomHistoryRange = useCallback(
    (startMs: number, endMs: number) => {
      setCustomStartMs(startMs);
      setCustomEndMs(endMs);
      setHistoryRange(HistoryRange.CUSTOM);
      fetchHistory({ range: HistoryRange.CUSTOM, startMs, endMs });
    },
    [fetchHistory]
  );

  // Derived Storm Summary, Rolling Wind Rose Points, and 24h Distribution Analytics
  const stormSummary = useMemo(
    () =>
      buildStormSummary({
        allObservations24h: observations24h,
        rapidWindSpikes,
        interval: stormInterval,
        siteCalibration: preferences.siteCalibration,
        openTerrainTrim: preferences.openTerrainTrim,
        latitudeDeg: preferences.stationConnection.latitudeDeg,
        longitudeDeg: preferences.stationConnection.longitudeDeg,
        elevationMeters,
        timezoneId: preferences.stationConnection.timezoneId,
        recentStrikes,
        lastPrecipOnsetMs,
        severeConvectiveRiskEnabled: preferences.severeConvectiveRiskEnabled,
      }),
    [
      observations24h,
      rapidWindSpikes,
      stormInterval,
      preferences.siteCalibration,
      preferences.openTerrainTrim,
      preferences.stationConnection.latitudeDeg,
      preferences.stationConnection.longitudeDeg,
      preferences.stationConnection.timezoneId,
      elevationMeters,
      recentStrikes,
      lastPrecipOnsetMs,
      preferences.severeConvectiveRiskEnabled,
    ]
  );

  // Shared 1-hour rolling peak gust used by Dashboard -> Est. Open-Terrain Wind (10m)
  // so 10m Peak Gust matches Storm Center (1h) identically.
  const rolling1hPeak = useMemo(
    () =>
      computeRolling1hPeakGust({
        allObservations24h: observations24h,
        rapidWindSpikes,
        siteCalibration: preferences.siteCalibration,
        openTerrainTrim: preferences.openTerrainTrim,
      }),
    [observations24h, rapidWindSpikes, preferences.siteCalibration, preferences.openTerrainTrim]
  );

  // Rolling 60-minute storm summary for top marquee Slot 2 (SQUALL / FRONTAL within 60m)
  const rolling60mSummary = useMemo(() => {
    if (stormInterval === StormInterval.ONE_HOUR) {
      return stormSummary;
    }
    return buildStormSummary({
      allObservations24h: observations24h,
      rapidWindSpikes,
      interval: StormInterval.ONE_HOUR,
      siteCalibration: preferences.siteCalibration,
      openTerrainTrim: preferences.openTerrainTrim,
      latitudeDeg: preferences.stationConnection.latitudeDeg,
      longitudeDeg: preferences.stationConnection.longitudeDeg,
      elevationMeters,
      timezoneId: preferences.stationConnection.timezoneId,
      recentStrikes,
      lastPrecipOnsetMs,
      severeConvectiveRiskEnabled: preferences.severeConvectiveRiskEnabled,
    });
  }, [
    stormInterval,
    stormSummary,
    observations24h,
    rapidWindSpikes,
    preferences.siteCalibration,
    preferences.openTerrainTrim,
    preferences.stationConnection.latitudeDeg,
    preferences.stationConnection.longitudeDeg,
    preferences.stationConnection.timezoneId,
    elevationMeters,
    recentStrikes,
    lastPrecipOnsetMs,
    preferences.severeConvectiveRiskEnabled,
  ]);

  // Rolling 30-minute peak gust for top marquee Slot 1 (HIGH WIND ALERT 30m Peak)
  const rolling30mPeak = useMemo(() => {
    const latestObsMs =
      observations24h.length > 0 ? observations24h[observations24h.length - 1].timestampMs : 0;
    const nowMs = Math.max(Date.now(), liveTick.lastUpdatedMs || 0, latestObsMs);
    const cutoffMs = nowMs - 30 * 60_000;

    let best10mMph = 0;
    let rawFor10mMph = 0;
    let best10mDirDeg = 0;
    let best10mTsMs: number | null = null;

    let bestRawMph = 0;
    let est10mForRawMph = 0;
    let bestRawDirDeg = 0;
    let bestRawTsMs: number | null = null;

    const consider = (avgMph: number, gustMph: number, dirDeg: number, tsMs: number) => {
      if (tsMs < cutoffMs) return;
      const est = estimateOpenTerrainWind(
        avgMph,
        gustMph,
        dirDeg,
        preferences.openTerrainTrim,
        preferences.siteCalibration,
        true
      );
      if (est.estPeakGustMph >= best10mMph) {
        best10mMph = est.estPeakGustMph;
        rawFor10mMph = gustMph;
        best10mDirDeg = dirDeg;
        best10mTsMs = tsMs;
      }
      if (gustMph >= bestRawMph) {
        bestRawMph = gustMph;
        est10mForRawMph = est.estPeakGustMph;
        bestRawDirDeg = dirDeg;
        bestRawTsMs = tsMs;
      }
    };

    for (const obs of observations24h) {
      if (obs.timestampMs < cutoffMs) continue;
      consider(obs.avgMph, obs.gustMph, obs.directionDeg, obs.timestampMs);
    }
    for (const spike of rapidWindSpikes) {
      if (spike.timestampMs < cutoffMs) continue;
      consider(spike.avgMph, spike.gustMph, spike.directionDeg, spike.timestampMs);
    }
    if (liveTick.lastUpdatedMs >= cutoffMs && liveTick.gustMph > 0) {
      consider(
        liveTick.avg1mMph,
        liveTick.gustMph,
        liveTick.peakGustDirectionDeg ?? liveTick.directionDeg,
        liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs
      );
    }

    return {
      est10mPeakGustMph: best10mMph,
      rawGustFor10mPeakMph: rawFor10mMph,
      est10mPeakDirectionDeg: best10mDirDeg,
      est10mPeakTimestampMs: best10mTsMs,
      rawPeakGustMph: bestRawMph,
      est10mForRawPeakMph: est10mForRawMph,
      rawPeakDirectionDeg: bestRawDirDeg,
      rawPeakTimestampMs: bestRawTsMs,
    };
  }, [
    observations24h,
    rapidWindSpikes,
    liveTick.lastUpdatedMs,
    liveTick.avg1mMph,
    liveTick.gustMph,
    liveTick.directionDeg,
    liveTick.peakGustDirectionDeg,
    liveTick.peakGustTimestampMs,
    preferences.openTerrainTrim,
    preferences.siteCalibration,
  ]);

  const isPressureFallWatchActive =
    stormSummary.stormLifecycle.stage === StormSystemLifecycleStage.APPROACHING_SYSTEM ||
    stormSummary.stormLifecycle.stage === StormSystemLifecycleStage.ACTIVE_SYSTEM_BREAK;

  // Shared live Sky Cover & Precipitation Phase for the pinned top status/alert banner
  const pinnedSkyCover = useMemo(
    () =>
      estimateSkyCover({
        solarRadiationWm2: telemetry.solarRadiationWm2,
        timestampMs: telemetry.lastUpdatedMs || Date.now(),
        latitudeDeg: preferences.stationConnection.latitudeDeg,
        longitudeDeg: preferences.stationConnection.longitudeDeg,
        timezoneId: preferences.stationConnection.timezoneId,
        elevationMeters,
      }),
    [
      telemetry.solarRadiationWm2,
      telemetry.lastUpdatedMs,
      preferences.stationConnection.latitudeDeg,
      preferences.stationConnection.longitudeDeg,
      preferences.stationConnection.timezoneId,
      elevationMeters,
    ]
  );

  const pinnedEst10mAvgMph = useMemo(
    () =>
      estimateOpenTerrainWind(
        telemetry.windAvg1mMph,
        telemetry.windGustMph,
        liveTick.lastUpdatedMs > 0 ? liveTick.directionDeg : telemetry.windDirectionDeg,
        preferences.openTerrainTrim,
        preferences.siteCalibration,
        true
      ).estSustainedMph,
    [
      telemetry.windAvg1mMph,
      telemetry.windGustMph,
      telemetry.windDirectionDeg,
      liveTick.lastUpdatedMs,
      liveTick.directionDeg,
      preferences.openTerrainTrim,
      preferences.siteCalibration,
    ]
  );

  const pinnedRain12HrIn =
    stormSummary.rainAccum12HrIn > 0 || stormSummary.windPoints.length > 0
      ? stormSummary.rainAccum12HrIn
      : telemetry.rainTodayIn;

  const pinnedPhaseAnalysis = useMemo(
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
        rainAccum12HrIn: pinnedRain12HrIn,
        rawAvgWindMph: telemetry.windAvg1mMph,
        est10mAvgWindMph: pinnedEst10mAvgMph,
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
        windDirectionDeg:
          liveTick.lastUpdatedMs > 0 ? liveTick.directionDeg : telemetry.windDirectionDeg,
        pressureDelta3HrInHg: stormSummary.pressureDelta3HrInHg,
        pressureDelta1HrInHg: stormSummary.pressureDelta1HrInHg,
        relativeHumidityPct: telemetry.relativeHumidityPct,
        skyCover: pinnedSkyCover,
        siteCalibration: preferences.siteCalibration,
        upperAirData,
      }),
    [
      telemetry,
      liveTick.lastUpdatedMs,
      liveTick.directionDeg,
      liveTick.gustMph,
      stormSummary,
      pinnedRain12HrIn,
      pinnedEst10mAvgMph,
      pinnedSkyCover,
      preferences.siteCalibration,
      upperAirData,
    ]
  );

  const pinnedValleyFeelsOffsetF = useMemo(
    () =>
      computeTaperedValleyFeelsLikeOffsetF({
        siteCalibration: preferences.siteCalibration,
        solarRadiationWm2: telemetry.solarRadiationWm2,
        sustainedWindMph: telemetry.windAvg1mMph,
        isActiveHapticRain: stormSummary.isActiveHapticRain,
      }),
    [
      preferences.siteCalibration,
      telemetry.solarRadiationWm2,
      telemetry.windAvg1mMph,
      stormSummary.isActiveHapticRain,
    ]
  );

  const pinnedFeelsLikeTempF = useMemo(
    () =>
      calculateThermalComfortIndex({
        airTempF: telemetry.airTempF,
        windSpeedMph: telemetry.windAvg1mMph,
        relativeHumidityPct: telemetry.relativeHumidityPct,
        openTerrainWindMph: pinnedEst10mAvgMph,
        solarRadiationWm2: telemetry.solarRadiationWm2,
        isValleyColdPool:
          pinnedPhaseAnalysis.valleyColdPoolStage !== ValleyColdPoolStage.INACTIVE,
        valleyColdPoolOffsetF: pinnedValleyFeelsOffsetF,
        feelsLikeMode: preferences.feelsLikeMode,
      }).indexTempF,
    [
      telemetry.airTempF,
      telemetry.windAvg1mMph,
      telemetry.relativeHumidityPct,
      telemetry.solarRadiationWm2,
      pinnedEst10mAvgMph,
      pinnedPhaseAnalysis.valleyColdPoolStage,
      pinnedValleyFeelsOffsetF,
      preferences.feelsLikeMode,
    ]
  );

  const pinnedEffectivePeakGustMph = Math.max(
    liveTick.gustMph,
    stormSummary.committedPeakGustMph
  );
  const pinnedRawPeakIsLive =
    liveTick.gustMph >= stormSummary.committedPeakGustMph && liveTick.lastUpdatedMs > 0;
  const pinnedEffectivePeakDirDeg = pinnedRawPeakIsLive
    ? liveTick.peakGustDirectionDeg ?? liveTick.directionDeg
    : stormSummary.peakGustDirectionDeg;
  const pinnedEffectivePeakTimestampMs = pinnedRawPeakIsLive
    ? liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs
    : stormSummary.peakGustTimestampMs;

  const liveTickEst10mGustMph = estimateOpenTerrainWind(
    liveTick.avg1mMph,
    liveTick.gustMph,
    liveTick.peakGustDirectionDeg ?? liveTick.directionDeg,
    preferences.openTerrainTrim,
    preferences.siteCalibration,
    true
  ).estPeakGustMph;
  const stormSummaryFallback10mGustMph = estimateOpenTerrainWind(
    stormSummary.avgWindMph,
    stormSummary.committedPeakGustMph,
    stormSummary.peakGustDirectionDeg,
    preferences.openTerrainTrim,
    preferences.siteCalibration,
    true
  ).estPeakGustMph;
  const summaryPeak10mMph =
    stormSummary.peak10mGustTimestampMs != null
      ? stormSummary.peak10mGustMph
      : stormSummaryFallback10mGustMph;
  const summaryPeak10mDirDeg =
    stormSummary.peak10mGustTimestampMs != null
      ? stormSummary.peak10mGustDirectionDeg
      : stormSummary.peakGustDirectionDeg;
  const summaryPeak10mTsMs =
    stormSummary.peak10mGustTimestampMs ?? stormSummary.peakGustTimestampMs;
  const pinned10mPeakIsLive =
    liveTick.lastUpdatedMs > 0 && liveTickEst10mGustMph >= summaryPeak10mMph;
  const pinnedEffective10mPeakGustMph = Math.max(liveTickEst10mGustMph, summaryPeak10mMph);
  const pinnedEffective10mPeakDirDeg = pinned10mPeakIsLive
    ? liveTick.peakGustDirectionDeg ?? liveTick.directionDeg
    : summaryPeak10mDirDeg;
  const pinnedEffective10mPeakTimestampMs = pinned10mPeakIsLive
    ? liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs
    : summaryPeak10mTsMs;

  const is10mAlertSource = preferences.windAlertSource !== WindAlertSource.RAW_SENSOR;
  const pinnedActiveAlertGustMph = is10mAlertSource
    ? pinnedEffective10mPeakGustMph
    : pinnedEffectivePeakGustMph;
  const pinnedGustTriggered =
    preferences.alertsEnabled &&
    (telemetry.isVerifiedLive || stormSummary.windPoints.length > 0) &&
    pinnedActiveAlertGustMph >= preferences.gustThresholdMph;
  const pinnedLightningTriggered =
    preferences.alertsEnabled &&
    stormSummary.hasConfirmedLightning &&
    stormSummary.closestStrikeMi != null &&
    stormSummary.closestStrikeMi <= preferences.lightningAlertDistanceMi;

  // Log all active meteorological watches, advisories, frontal passages, precipitation, and
  // squall/shear events to Recent Alert Log with strict 60-minute per-event deduplication.
  useEffect(() => {
    if (!isConfigured || !telemetry.isVerifiedLive || observations24h.length < 4) return;
    const SIXTY_MIN_MS = ALERT_DEDUP_COOLDOWN_MS;
    const pDelta3hStr = `${stormSummary.pressureDelta3HrInHg >= 0 ? '+' : ''}${stormSummary.pressureDelta3HrInHg.toFixed(2)}`;

    if (preferences.severeConvectiveRiskEnabled && stormSummary.severeConvective.active) {
      pushAlert(
        'severe_convective_rotation',
        'warning',
        '⚠️ Elevated Tornadic Activity Risk — Check NWS',
        stormSummary.severeConvective.summary,
        SIXTY_MIN_MS
      );
    }
    if (stormSummary.tropicalStormWatch.active) {
      pushAlert(
        'tropical_rapid_deepening_watch',
        stormSummary.tropicalStormWatch.severity === 'hurricane_gale' ? 'warning' : 'watch',
        'Tropical / Rapid-Deepening Watch',
        stormSummary.tropicalStormWatch.summary,
        SIXTY_MIN_MS
      );
    }
    if (stormSummary.squallLine.active) {
      pushAlert(
        'squall_line_gust_front',
        'warning',
        'Squall Line / Gust Front',
        stormSummary.squallLine.summary,
        SIXTY_MIN_MS
      );
    }
    if (stormSummary.gustyConditions.lowLevelShearWatchActive) {
      pushAlert(
        'low_level_shear_watch',
        'warning',
        'Low-Level Shear Watch',
        stormSummary.gustyConditions.summary,
        SIXTY_MIN_MS
      );
    } else if (stormSummary.gustyConditions.active) {
      pushAlert(
        'gusty_conditions_watch',
        'watch',
        'Gusty Conditions Watch',
        stormSummary.gustyConditions.summary,
        SIXTY_MIN_MS
      );
    }

    const use10mAlertSrc = preferences.windAlertSource !== WindAlertSource.RAW_SENSOR;
    const primaryWatchGustMph = use10mAlertSrc
      ? pinnedEffective10mPeakGustMph
      : pinnedEffectivePeakGustMph;
    const elevatedWindWatchLive =
      !pinnedGustTriggered &&
      (primaryWatchGustMph >= Math.max(12, preferences.gustThresholdMph * 0.8) ||
        (!use10mAlertSrc && pinnedEffective10mPeakGustMph >= 20.0));
    if (elevatedWindWatchLive) {
      const uLabel = windUnitLabel(preferences.windUnit);
      const rawStr = `${formatWindValue(pinnedEffectivePeakGustMph, preferences.windUnit)} ${uLabel}`;
      const est10mStr = `${formatWindValue(pinnedEffective10mPeakGustMph, preferences.windUnit)} ${uLabel}`;
      const threshStr = `${formatWindValue(preferences.gustThresholdMph, preferences.windUnit, 0)} ${uLabel}`;
      const dirCardinal = degreesToCardinal(
        use10mAlertSrc ? pinnedEffective10mPeakDirDeg : pinnedEffectivePeakDirDeg
      );
      pushAlert(
        'elevated_wind_watch',
        'watch',
        'Elevated Wind / Gust Watch',
        use10mAlertSrc
          ? `10m Peak Gust ${est10mStr} (Raw ${rawStr}) ${dirCardinal} approaching ${threshStr} threshold.`
          : `Raw Peak Gust ${rawStr} (10m ${est10mStr}) ${dirCardinal} approaching ${threshStr} threshold.`,
        SIXTY_MIN_MS
      );
    }

    const calRateInHr = calibrateRainRate(
      stormSummary.liveRainRateInHr,
      preferences.rainCalibrationTrim
    );
    if (stormSummary.heavyRainWatchActive) {
      pushAlert(
        'heavy_rain_watch',
        'watch',
        'Heavy Rain Watch',
        `Rate ${stormSummary.liveRainRateInHr.toFixed(2)} in/hr • Cal. ${calRateInHr.toFixed(2)} in/hr • Today ${todayRawRainIn.toFixed(2)} in • Pressure ${telemetry.pressureInHg.toFixed(2)} inHg (${pDelta3hStr} inHg/3h).`,
        SIXTY_MIN_MS
      );
    } else if (
      stormSummary.stormLifecycle.stage === StormSystemLifecycleStage.ACTIVE_PRECIPITATION ||
      stormSummary.liveRainRateInHr > 0.0005
    ) {
      const pLabel = formatPrecipTypeBannerLabel(pinnedPhaseAnalysis);
      pushAlert(
        'active_precipitation',
        'info',
        `Active Precipitation • ${pLabel}`,
        `Rate ${stormSummary.liveRainRateInHr.toFixed(2)} in/hr • Cal. ${calRateInHr.toFixed(2)} in/hr • Today ${todayRawRainIn.toFixed(2)} in • Pressure ${telemetry.pressureInHg.toFixed(2)} inHg (${pDelta3hStr} inHg/3h).`,
        SIXTY_MIN_MS
      );
    } else if (
      stormSummary.stormLifecycle.stage === StormSystemLifecycleStage.ACTIVE_SYSTEM_BREAK
    ) {
      pushAlert(
        'active_system_break',
        'watch',
        'Active System • Break in Precip',
        stormSummary.stormLifecycle.summary,
        SIXTY_MIN_MS
      );
    }

    if (stormSummary.stormLifecycle.stage === StormSystemLifecycleStage.APPROACHING_SYSTEM) {
      pushAlert(
        'approaching_system',
        'watch',
        'Approaching System',
        stormSummary.approachingSystem.summary,
        SIXTY_MIN_MS
      );
    }
    if (isFrontalPassageRegime(stormSummary.frontalBoundary.regime)) {
      const frontalKey = `frontal_${stormSummary.frontalBoundary.regime.toLowerCase()}`;
      pushAlert(
        frontalKey,
        'watch',
        stormSummary.frontalBoundary.label,
        stormSummary.frontalBoundary.summary,
        resolveAlertDedupCooldownMs(frontalKey, SIXTY_MIN_MS)
      );
    }
    if (stormSummary.seaLakeBreeze.active) {
      pushAlert(
        'sea_lake_breeze_front',
        'watch',
        'Sea / Lake Breeze Front',
        stormSummary.seaLakeBreeze.summary,
        SIXTY_MIN_MS
      );
    }
    if (pinnedPhaseAnalysis.lakeEffectSnowRisk || stormSummary.lakeEffectSnow.active) {
      pushAlert(
        'lake_effect_snow_band',
        'watch',
        '❄️ Lake-Effect Snow Band Risk',
        pinnedPhaseAnalysis.lakeEffectSnowSummary ?? stormSummary.lakeEffectSnow.summary,
        SIXTY_MIN_MS
      );
    }
    if (stormSummary.downslopeWarming.active) {
      pushAlert(
        'downslope_warming_foehn',
        'watch',
        'Downslope Warming (Foehn / Chinook)',
        stormSummary.downslopeWarming.summary,
        SIXTY_MIN_MS
      );
    }
    if (!stormSummary.isActiveHapticRain && pinnedPhaseAnalysis.isActiveFog) {
      pushAlert(
        'active_fog_advisory',
        'info',
        'Active Fog Advisory',
        `Low visibility / ground fog risk (Spread ${pinnedPhaseAnalysis.dewPointSpreadF.toFixed(1)}°F · ${pinnedPhaseAnalysis.cloudBaseStatus} · ${telemetry.pressureInHg.toFixed(2)} inHg).`,
        SIXTY_MIN_MS
      );
    }
  }, [
    isConfigured,
    telemetry.isVerifiedLive,
    telemetry.pressureInHg,
    observations24h.length,
    stormSummary.severeConvective,
    stormSummary.tropicalStormWatch,
    stormSummary.seaLakeBreeze,
    stormSummary.lakeEffectSnow,
    stormSummary.downslopeWarming,
    stormSummary.squallLine,
    stormSummary.gustyConditions,
    stormSummary.approachingSystem,
    stormSummary.stormLifecycle,
    stormSummary.frontalBoundary,
    stormSummary.heavyRainWatchActive,
    stormSummary.liveRainRateInHr,
    stormSummary.isActiveHapticRain,
    stormSummary.avgWindMph,
    stormSummary.pressureDelta3HrInHg,
    pinnedEffectivePeakGustMph,
    pinnedEffectivePeakDirDeg,
    pinnedEffective10mPeakGustMph,
    pinnedEffective10mPeakDirDeg,
    pinnedGustTriggered,
    pinnedPhaseAnalysis,
    todayRawRainIn,
    preferences.openTerrainTrim,
    preferences.rainCalibrationTrim,
    preferences.siteCalibration,
    preferences.gustThresholdMph,
    preferences.windAlertSource,
    preferences.windUnit,
    preferences.severeConvectiveRiskEnabled,
    pushAlert,
  ]);

  // Immediately clear any dismissible tornadic risk card if user switches the toggle OFF
  useEffect(() => {
    if (!preferences.severeConvectiveRiskEnabled) {
      setAlerts((prev) => prev.filter((a) => a.eventKey !== 'severe_convective_rotation'));
    }
  }, [preferences.severeConvectiveRiskEnabled]);

  const dashboardRollingRosePoints = useMemo(() => {
    const hours = dashboardRoseWindow === RollingWindWindow.ONE_HOUR ? 1 : 3;
    const cutoff = Date.now() - hours * 3600_000;
    return observations24h
      .filter((o) => o.timestampMs >= cutoff)
      .map((o) => ({
        timestampMs: o.timestampMs,
        avgMph: o.avgMph,
        lullMph: o.lullMph,
        gustMph: o.gustMph,
        directionDeg: o.directionDeg,
        rawRainIn: o.rainIntervalIn,
        calibratedRainBaseIn: calibrateRainIncrementBase(o.rainIntervalIn, o.rainRateInHr),
        pressureInHg: isValidBarometerInHg(o.pressureInHg) ? o.pressureInHg : null,
        dewPointF: o.dewPointF,
      }));
  }, [observations24h, dashboardRoseWindow]);

  const analytics24h = useMemo(() => {
    const rawGusts = observations24h.map((o) => o.gustMph);
    const rawWinds = observations24h.map((o) => o.avgMph);
    const adjGusts: number[] = [];
    const adjWinds: number[] = [];

    let peak24hGustMph = 0;
    let peak24hGustDirectionDeg = 0;
    let peak24hGustTimestampMs: number | null = null;
    let adjustedPeak24hGustMph = 0;
    let adjustedPeak24hGustDirectionDeg = 0;
    let adjustedPeak24hGustTimestampMs: number | null = null;

    for (const o of observations24h) {
      const est = estimateOpenTerrainWind(
        o.avgMph,
        o.gustMph,
        o.directionDeg,
        preferences.openTerrainTrim,
        preferences.siteCalibration,
        true
      );
      adjGusts.push(est.estPeakGustMph);
      adjWinds.push(est.estSustainedMph);

      if (o.gustMph >= peak24hGustMph) {
        peak24hGustMph = o.gustMph;
        peak24hGustDirectionDeg = o.directionDeg;
        peak24hGustTimestampMs = o.timestampMs;
      }
      if (est.estPeakGustMph >= adjustedPeak24hGustMph) {
        adjustedPeak24hGustMph = est.estPeakGustMph;
        adjustedPeak24hGustDirectionDeg = o.directionDeg;
        adjustedPeak24hGustTimestampMs = o.timestampMs;
      }
    }

    const cutoff24h = Date.now() - 24 * 3600_000;
    for (const spike of rapidWindSpikes) {
      if (spike.timestampMs < cutoff24h) continue;
      const est = estimateOpenTerrainWind(
        spike.avgMph,
        spike.gustMph,
        spike.directionDeg,
        preferences.openTerrainTrim,
        preferences.siteCalibration,
        true
      );
      if (spike.gustMph >= peak24hGustMph) {
        peak24hGustMph = spike.gustMph;
        peak24hGustDirectionDeg = spike.directionDeg;
        peak24hGustTimestampMs = spike.timestampMs;
      }
      if (est.estPeakGustMph >= adjustedPeak24hGustMph) {
        adjustedPeak24hGustMph = est.estPeakGustMph;
        adjustedPeak24hGustDirectionDeg = spike.directionDeg;
        adjustedPeak24hGustTimestampMs = spike.timestampMs;
      }
    }

    return {
      gustDistribution24h: computeWindDistribution(rawGusts),
      windDistribution24h: computeWindDistribution(rawWinds),
      peak24hGustMph,
      peak24hGustDirectionDeg,
      peak24hGustTimestampMs,
      peak24hWindMph: rawWinds.length > 0 ? Math.max(...rawWinds) : 0,
      adjustedGustDistribution24h: computeWindDistribution(adjGusts),
      adjustedWindDistribution24h: computeWindDistribution(adjWinds),
      adjustedPeak24hGustMph,
      adjustedPeak24hGustDirectionDeg,
      adjustedPeak24hGustTimestampMs,
      adjustedPeak24hWindMph: adjWinds.length > 0 ? Math.max(...adjWinds) : 0,
      sampleCount24h: observations24h.length,
    };
  }, [observations24h, rapidWindSpikes, preferences.openTerrainTrim, preferences.siteCalibration]);

  const handleToggleBrowserNotifications = async () => {
    if (preferences.browserNotificationsEnabled) {
      updatePreferences((prev) => ({ ...prev, browserNotificationsEnabled: false }));
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    if (perm === 'granted') {
      updatePreferences((prev) => ({ ...prev, browserNotificationsEnabled: true }));
      pushAlert(
        'notif_enabled',
        'info',
        'Browser Notifications Enabled',
        'High wind gusts, lightning strikes, and rain onset alerts will also notify via browser push.',
        0
      );
    } else {
      pushAlert(
        'notif_denied',
        'info',
        'Browser Notifications Unavailable',
        'In-app weather alert banners remain active. Allow notifications in your browser settings to enable desktop push.',
        0
      );
    }
  };

  const navItems: { id: AppTab; label: string }[] = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'storm', label: 'Storm Center' },
    { id: 'history', label: 'History & Trends' },
    { id: 'alerts', label: 'Wind Alerts' },
    { id: 'settings', label: 'Settings' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6FA] dark:bg-[#0B0F17] text-[#0F172A] dark:text-[#F8FAFC] transition-colors">
      {/* Strict 3-Zone Top Navigation Bar (100% viewport width) */}
      <header className="sticky top-0 z-30 w-full flex flex-col bg-[#F4F6FA]/95 dark:bg-[#0B0F17]/95 backdrop-blur-sm">
        <div className="w-full bg-white/95 dark:bg-[#0B0F17]/95 border-b border-[#DCE3EE] dark:border-[#1E293B]">
          <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-8">
            {/* Zone 1: Single-line Brand Wordmark */}
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Tempest Wind
            </button>

            {/* Zone 2: Clean Single-Line Nav Links */}
            <nav className="hidden md:flex items-center gap-7" aria-label="Primary navigation">
              {navItems.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b-2 cursor-pointer ${
                      active
                        ? 'text-slate-950 dark:text-white border-sky-500'
                        : 'text-slate-600 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Single Primary Action (Dark / Light Theme Switch) */}
            <button
              type="button"
              onClick={() =>
                updatePreferences((prev) => ({ ...prev, darkModeEnabled: !prev.darkModeEnabled }))
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#EEF2F7] dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-800 dark:text-slate-200 hover:border-sky-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              aria-label={preferences.darkModeEnabled ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {preferences.darkModeEnabled ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-700" />
                  <span>Dark</span>
                </>
              )}
            </button>
          </div>

          {/* Compact Mobile Navigation Tabs */}
          <nav
            className="md:hidden border-t border-[#E6ECF5] dark:border-[#1E293B] px-2 py-1.5 flex items-center gap-1 overflow-x-auto"
            aria-label="Mobile navigation"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Pinned Viewport Top Alert Banner directly underneath Navigation Bar with 8px (mb-2) bottom clearance */}
        {activeTab !== 'settings' && (
          <div className="mb-2">
            <StormConditionStatusBanner
              pinned
              summary={stormSummary}
              recent60mSummary={rolling60mSummary}
              phaseAnalysis={pinnedPhaseAnalysis}
              rainEventTotalIn={stormSummary.rainAccumIn || telemetry.rainTodayIn}
              todayRainIn={todayRawRainIn}
              effectivePeakGustMph={pinnedEffectivePeakGustMph}
              effectivePeakDirectionDeg={pinnedEffectivePeakDirDeg}
              effectivePeakTimestampMs={pinnedEffectivePeakTimestampMs}
              effective10mPeakGustMph={pinnedEffective10mPeakGustMph}
              effective10mPeakDirectionDeg={pinnedEffective10mPeakDirDeg}
              effective10mPeakTimestampMs={pinnedEffective10mPeakTimestampMs}
              rolling30mPeak={rolling30mPeak}
              liveFeelsLikeTempF={pinnedFeelsLikeTempF}
              liveAvgWindMph={
                liveTick.lastUpdatedMs > 0 ? liveTick.avg1mMph : telemetry.windAvg1mMph
              }
              liveEst10mAvgWindMph={pinnedEst10mAvgMph}
              liveWindDirectionDeg={
                liveTick.lastUpdatedMs > 0 ? liveTick.directionDeg : telemetry.windDirectionDeg
              }
              alertsEnabled={preferences.alertsEnabled}
              windAlertSource={preferences.windAlertSource}
              timezoneId={preferences.stationConnection.timezoneId}
              openTerrainTrim={preferences.openTerrainTrim}
              rainCalibrationTrim={preferences.rainCalibrationTrim}
              gustTriggered={pinnedGustTriggered}
              lightningTriggered={pinnedLightningTriggered}
              gustThresholdMph={preferences.gustThresholdMph}
              lightningThresholdMi={preferences.lightningAlertDistanceMi}
              unit={preferences.windUnit}
              pressureFallWatchActive={isPressureFallWatchActive}
              telemetry={telemetry}
              skyCover={pinnedSkyCover}
              siteCalibration={preferences.siteCalibration}
              isConfigured={isConfigured}
              onOpenStormCenter={activeTab !== 'storm' ? () => setActiveTab('storm') : undefined}
            />
          </div>
        )}
      </header>

      {/* Adaptive Main Content Container (centered max-w-[1440px] across Phone, Tablet, HD, 2K & 4K) */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-5">
        {/* Dismissible In-App Alert Banner Stack */}
        {alerts.length > 0 && (
          <div className="space-y-2 mb-4" role="region" aria-label="Active weather alerts">
            {alerts.map((alert) => (
              <div
                key={alert.id}
                className={`rounded-xl border px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
                  alert.level === 'warning'
                    ? 'bg-rose-500/12 border-rose-500/45 text-rose-950 dark:text-rose-100'
                    : alert.level === 'watch'
                    ? 'bg-amber-500/12 border-amber-500/45 text-amber-950 dark:text-amber-100'
                    : 'bg-sky-500/12 border-sky-500/45 text-sky-950 dark:text-sky-100'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {alert.level === 'info' ? (
                    <Bell className="w-4 h-4 shrink-0 text-sky-500" />
                  ) : (
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 ${
                        alert.level === 'warning' ? 'text-rose-500' : 'text-amber-500'
                      }`}
                    />
                  )}
                  <div className="min-w-0">
                    <span className="font-semibold">{alert.title}: </span>
                    <span className="opacity-90">{alert.message}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissAlert(alert.id)}
                  className="p-1 rounded-md opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                  aria-label="Dismiss alert"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'dashboard' && (
          <DashboardScreen
            preferences={preferences}
            telemetry={telemetry}
            liveTick={liveTick}
            rolling1hPeak={rolling1hPeak}
            recentSamples={recentSamples}
            stormSummary={stormSummary}
            upperAirData={upperAirData}
            streamStatus={streamStatus}
            dashboardRollingRosePoints={dashboardRollingRosePoints}
            dashboardRoseWindow={dashboardRoseWindow}
            isStormLoading={isStormLoading}
            isPressureFallWatchActive={isPressureFallWatchActive}
            todayCalibratedRainBaseIn={todayCalibratedRainBaseIn}
            gustDistribution24h={analytics24h.gustDistribution24h}
            windDistribution24h={analytics24h.windDistribution24h}
            peak24hGustMph={analytics24h.peak24hGustMph}
            peak24hGustDirectionDeg={analytics24h.peak24hGustDirectionDeg}
            peak24hGustTimestampMs={analytics24h.peak24hGustTimestampMs}
            peak24hWindMph={analytics24h.peak24hWindMph}
            adjustedGustDistribution24h={analytics24h.adjustedGustDistribution24h}
            adjustedWindDistribution24h={analytics24h.adjustedWindDistribution24h}
            adjustedPeak24hGustMph={analytics24h.adjustedPeak24hGustMph}
            adjustedPeak24hGustDirectionDeg={analytics24h.adjustedPeak24hGustDirectionDeg}
            adjustedPeak24hGustTimestampMs={analytics24h.adjustedPeak24hGustTimestampMs}
            adjustedPeak24hWindMph={analytics24h.adjustedPeak24hWindMph}
            sampleCount24h={analytics24h.sampleCount24h}
            onSelectCompass10mMode={(is10m) =>
              updatePreferences((prev) => ({ ...prev, isCompass10mMode: is10m }))
            }
            onSelectFeelsLikeMode={(mode: FeelsLikeMode) =>
              updatePreferences((prev) => ({ ...prev, feelsLikeMode: mode }))
            }
            onSelectUnit={(unit: WindUnit) =>
              updatePreferences((prev) => ({ ...prev, windUnit: unit }))
            }
            onSelectRollingRoseWindow={handleSelectDashboardRoseWindow}
            onToggleBrowserNotifications={handleToggleBrowserNotifications}
            onUpdateOpenTerrainTrim={(trim) =>
              updatePreferences((prev) => ({ ...prev, openTerrainTrim: trim }))
            }
            onUpdateRainCalibrationTrim={(trim) =>
              updatePreferences((prev) => ({
                ...prev,
                rainCalibrationTrim: trim,
                siteCalibration: { ...prev.siteCalibration, rainGaugeMultiplier: trim },
              }))
            }
            onOpenHistory={() => setActiveTab('history')}
            onOpenStormCenter={() => setActiveTab('storm')}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'history' && (
          <HistoryScreen
            preferences={preferences}
            activeRange={historyRange}
            customStartMs={customStartMs}
            customEndMs={customEndMs}
            chartPoints={historyChartPoints}
            rawPoints={historyRawPoints}
            rapidWindSpikes={rapidWindSpikes}
            isLoading={isHistoryLoading}
            error={historyError}
            onSelectRange={setHistoryRange}
            onApplyCustomRange={handleApplyCustomHistoryRange}
            onRefresh={() => fetchHistory()}
            onSelectUnit={(unit: WindUnit) =>
              updatePreferences((prev) => ({ ...prev, windUnit: unit }))
            }
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'storm' && (
          <StormCenterScreen
            preferences={preferences}
            telemetry={telemetry}
            stormSummary={stormSummary}
            upperAirData={upperAirData}
            isPressureFallWatchActive={isPressureFallWatchActive}
            isLoading={isStormLoading}
            onSelectInterval={handleSelectStormInterval}
            onToggleAlerts={(enabled) =>
              updatePreferences((prev) => ({ ...prev, alertsEnabled: enabled }))
            }
            onUpdateGustThreshold={(thresholdMph) =>
              updatePreferences((prev) => ({ ...prev, gustThresholdMph: thresholdMph }))
            }
            onOpenWindAlerts={() => setActiveTab('alerts')}
          />
        )}

        {activeTab === 'alerts' && (
          <WindAlertsScreen
            preferences={preferences}
            telemetry={telemetry}
            liveTick={liveTick}
            stormSummary={stormSummary}
            upperAirData={upperAirData}
            observations24h={observations24h}
            rapidWindSpikes={rapidWindSpikes}
            isPressureFallWatchActive={isPressureFallWatchActive}
            alertHistory={alertHistory}
            onUpdatePreferences={updatePreferences}
            onSelectUnit={(unit: WindUnit) =>
              updatePreferences((prev) => ({ ...prev, windUnit: unit }))
            }
            onTriggerTestAlert={() => {
              const uLabel = windUnitLabel(preferences.windUnit);
              const is10m = preferences.windAlertSource !== WindAlertSource.RAW_SENSOR;
              const srcLabel = is10m ? '10m Adjusted' : 'Raw Sensor';
              const rawPeakStr = `${formatWindValue(pinnedEffectivePeakGustMph, preferences.windUnit)} ${uLabel}`;
              const est10mPeakStr = `${formatWindValue(pinnedEffective10mPeakGustMph, preferences.windUnit)} ${uLabel}`;
              const threshStr = `${formatWindValue(preferences.gustThresholdMph, preferences.windUnit, 0)} ${uLabel}`;
              pushAlert(
                'test_alert',
                'watch',
                'Alert System Verified',
                is10m
                  ? `10m Peak Gust ${est10mPeakStr} (Raw ${rawPeakStr}) · Monitoring ${srcLabel} gusts ≥ ${threshStr} and lightning ≤ ${preferences.lightningAlertDistanceMi.toFixed(0)} mi.`
                  : `Raw Peak Gust ${rawPeakStr} (10m ${est10mPeakStr}) · Monitoring ${srcLabel} gusts ≥ ${threshStr} and lightning ≤ ${preferences.lightningAlertDistanceMi.toFixed(0)} mi.`,
                0
              );
            }}
            onClearAlertHistory={() => {
              alertLogClearedAtMsRef.current = Date.now();
              alertCooldownRef.current = {};
              setAlertHistory([]);
              if (activeAlertStationKey != null) {
                clearAlertHistoryStorage(activeAlertStationKey);
              }
            }}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            preferences={preferences}
            onUpdatePreferences={updatePreferences}
            onClearCredentials={() => {
              elevationLookupAttemptedRef.current = null;
              setPreferences((prev) => clearStoredCredentials(prev));
              setTelemetry(EMPTY_TELEMETRY);
              setUpperAirData(null);
              setObservations24h([]);
              setRapidWindSpikes([]);
              setRecentSamples([]);
              setHistoryChartPoints([]);
              setHistoryRawPoints([]);
              setRecentStrikes([]);
              setLiveTick({
                speedMph: 0,
                gustMph: 0,
                lullMph: 0,
                avg1mMph: 0,
                directionDeg: 0,
                beaufortDescription: 'Calm',
                lastUpdatedMs: 0,
              });
            }}
            onTriggerTestInAppAlert={() => {
              const uLabel = windUnitLabel(preferences.windUnit);
              const is10m = preferences.windAlertSource !== WindAlertSource.RAW_SENSOR;
              const srcLabel = is10m ? '10m Adjusted' : 'Raw Sensor';
              const rawPeakStr = `${formatWindValue(pinnedEffectivePeakGustMph, preferences.windUnit)} ${uLabel}`;
              const est10mPeakStr = `${formatWindValue(pinnedEffective10mPeakGustMph, preferences.windUnit)} ${uLabel}`;
              const threshStr = `${formatWindValue(preferences.gustThresholdMph, preferences.windUnit, 0)} ${uLabel}`;
              pushAlert(
                'test_alert',
                'watch',
                'Alert System Verified',
                is10m
                  ? `10m Peak Gust ${est10mPeakStr} (Raw ${rawPeakStr}) · Monitoring ${srcLabel} gusts ≥ ${threshStr} and lightning ≤ ${preferences.lightningAlertDistanceMi.toFixed(0)} mi.`
                  : `Raw Peak Gust ${rawPeakStr} (10m ${est10mPeakStr}) · Monitoring ${srcLabel} gusts ≥ ${threshStr} and lightning ≤ ${preferences.lightningAlertDistanceMi.toFixed(0)} mi.`,
                0
              );
            }}
          />
        )}
      </main>
    </div>
  );
}
