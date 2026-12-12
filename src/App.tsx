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
  RollingWindWindow,
  StormInterval,
  StormObservation,
  StreamStatus,
  TempestPreferences,
  ValleyColdPoolStage,
  WindSample,
  WindTelemetry,
  WindUnit,
} from './engine/types';
import {
  applyTrueNorthOffset,
  calibrateRainIncrementBase,
  estimateOpenTerrainWind,
} from './engine/calibration';
import {
  buildStormSummary,
  calculateDeltaTF,
  calculateDewPointF,
  calculateThermalComfortIndex,
  calculateWetBulbTempF,
  computeTaperedValleyFeelsLikeOffsetF,
  computeWindDistribution,
  evaluateValleyColdPoolStage,
} from './engine/meteorology';
import { beaufortDescriptionForMph, formatWindValue, windUnitLabel } from './engine/units';
import {
  extractReadableErrorMessage,
  sanitizePersonalAccessToken,
  weatherFlowClient,
  WeatherFlowSocketEvent,
} from './services/weatherFlow';
import { clearStoredCredentials, loadPreferences, savePreferences } from './services/storage';
import {
  requestBrowserNotificationPermission,
  sendBrowserNotification,
} from './services/notifications';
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
  const [recentStrikes, setRecentStrikes] = useState<LightningStrikeEvent[]>([]);
  const [lastPrecipOnsetMs, setLastPrecipOnsetMs] = useState<number | null>(null);
  const [streamStatus, setStreamStatus] = useState<StreamStatus>({ kind: 'unconfigured' });
  const [isStormLoading, setIsStormLoading] = useState(false);

  // Dashboard & Storm Center controls
  const [dashboardRoseWindow, setDashboardRoseWindow] = useState<RollingWindWindow>(
    RollingWindWindow.ONE_HOUR
  );
  const [stormInterval, setStormInterval] = useState<StormInterval>(StormInterval.TWELVE_HOURS);

  // Historical Charts state
  const [historyRange, setHistoryRange] = useState<HistoryRange>(HistoryRange.HOURS_24);
  const [customStartMs, setCustomStartMs] = useState<number>(() => Date.now() - 48 * 3600_000);
  const [customEndMs, setCustomEndMs] = useState<number>(() => Date.now());
  const [historyChartPoints, setHistoryChartPoints] = useState<HistoryPoint[]>([]);
  const [historyRawPoints, setHistoryRawPoints] = useState<HistoryPoint[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // In-app alert banners & session alert history
  const [alerts, setAlerts] = useState<InAppAlert[]>([]);
  const [alertHistory, setAlertHistory] = useState<InAppAlert[]>([]);
  const alertCooldownRef = useRef<Record<string, number>>({});
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;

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

  const updatePreferences = useCallback(
    (updater: (prev: TempestPreferences) => TempestPreferences) => {
      setPreferences((prev) => updater(prev));
    },
    []
  );

  const pushAlert = useCallback(
    (key: string, level: InAppAlert['level'], title: string, message: string, cooldownMs = 180_000) => {
      const now = Date.now();
      const last = alertCooldownRef.current[key] ?? 0;
      if (cooldownMs > 0 && now - last < cooldownMs) return;
      alertCooldownRef.current[key] = now;

      const id = `${key}_${now}`;
      const newAlert: InAppAlert = { id, level, title, message, timestampMs: now };
      setAlerts((prev) => [newAlert, ...prev].slice(0, 3));
      setAlertHistory((prev) => [newAlert, ...prev].slice(0, 40));

      sendBrowserNotification({
        title,
        body: message,
        tag: key,
        cooldownMs,
        enabled: prefsRef.current.browserNotificationsEnabled,
      });
    },
    []
  );

  const dismissAlert = useCallback((id: string) => {
    setAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  // Re-compute today's raw & calibrated rain strictly from obs_st[12] since local midnight
  const { todayRawRainIn, todayCalibratedRainBaseIn } = useMemo(() => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const midnightMs = startOfDay.getTime();
    let raw = 0;
    let calBase = 0;
    for (const obs of observations24h) {
      if (obs.timestampMs >= midnightMs) {
        raw += obs.rainIntervalIn;
        calBase += calibrateRainIncrementBase(obs.rainIntervalIn, obs.rainRateInHr);
      }
    }
    return { todayRawRainIn: raw, todayCalibratedRainBaseIn: calBase };
  }, [observations24h]);

  // Keep telemetry.rainTodayIn synchronized with raw midnight obs_st sum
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
  const elevationMeters = preferences.stationConnection.elevationMeters;
  const isConfigured = Boolean(token && stationId && deviceId);

  // Keep raw barometer sea-level reduction synchronized with discovered station elevation
  useEffect(() => {
    weatherFlowClient.setStationElevationMeters(elevationMeters);
  }, [elevationMeters]);

  // Immediately rotate cached/live wind directions when user adjusts True North Offset in Settings
  const prevTrueNorthOffsetRef = useRef(preferences.siteCalibration.trueNorthOffsetDeg);
  useEffect(() => {
    const nextOffset = preferences.siteCalibration.trueNorthOffsetDeg;
    const delta = nextOffset - prevTrueNorthOffsetRef.current;
    if (delta === 0) return;
    prevTrueNorthOffsetRef.current = nextOffset;
    const shiftDeg = (deg: number) => (((deg + delta) % 360) + 360) % 360;

    setLiveTick((prev) =>
      prev.lastUpdatedMs > 0 ? { ...prev, directionDeg: shiftDeg(prev.directionDeg) } : prev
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
  }, [preferences.siteCalibration.trueNorthOffsetDeg]);

  // Hydrate initial 24h raw device obs_st observations + connect live WebSocket (zero NearCast / station endpoints)
  useEffect(() => {
    if (!isConfigured || !stationId || !deviceId) {
      setStreamStatus({ kind: 'unconfigured' });
      weatherFlowClient.resetStationCalibration();
      return;
    }

    let cancelled = false;
    setStreamStatus({ kind: 'connecting' });
    setIsStormLoading(true);

    const hydrateDevice24h = async () => {
      try {
        const obs24 = await weatherFlowClient.fetchStormWindowObservations({
          token,
          hours: 24,
          deviceId,
          elevationMeters: prefsRef.current.stationConnection.elevationMeters,
          siteCalibration: prefsRef.current.siteCalibration,
        });
        if (!cancelled) {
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

          const latestObs = obs24[obs24.length - 1];
          if (latestObs) {
            const p = prefsRef.current;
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
            const ref3h = obs24.find((o) => o.timestampMs >= threeHrCutoff - 15 * 60_000 && o.pressureInHg > 20);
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
                    beaufortDescription: beaufortDescriptionForMph(latestObs.avgMph),
                    lastUpdatedMs: latestObs.timestampMs,
                  }
            );
          }
        }
      } catch (err) {
        if (!cancelled) {
          setStreamStatus({
            kind: 'error',
            message: extractReadableErrorMessage(err),
          });
        }
      } finally {
        if (!cancelled) setIsStormLoading(false);
      }
    };

    hydrateDevice24h();
    const pollInterval = setInterval(hydrateDevice24h, 5 * 60_000);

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
            const nextGust = Math.max(prev.gustMph, speed);
            return {
              ...prev,
              speedMph: speed,
              gustMph: nextGust,
              directionDeg: correctedDir,
              beaufortDescription: beaufortDescriptionForMph(speed),
              lastUpdatedMs: event.timestampMs,
            };
          });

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

          if (p.alertsEnabled && speed >= p.gustThresholdMph) {
            pushAlert(
              'gust_alert',
              'warning',
              'High Wind Gust Alert',
              `Live wind reached ${formatWindValue(speed, p.windUnit)} ${windUnitLabel(p.windUnit)} (threshold ${formatWindValue(p.gustThresholdMph, p.windUnit)} ${windUnitLabel(p.windUnit)}).`
            );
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
          const estOpen = estimateOpenTerrainWind(
            event.windAvgMph,
            event.windGustMph,
            correctedDir,
            p.openTerrainTrim,
            p.siteCalibration,
            true
          ).estSustainedMph;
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
            pressureInHg: event.isSeaLevelPressureCalibrated && event.pressureInHg > 20
              ? event.pressureInHg
              : prev.pressureInHg,
            uvIndex: event.uvIndex,
            solarRadiationWm2: event.solarRadiationWm2,
            illuminanceLux: event.illuminanceLux,
            batteryVolts: event.batteryVolts,
            lastUpdatedMs: event.timestampMs,
            isVerifiedLive: true,
          }));

          setLiveTick((prev) => ({
            ...prev,
            gustMph: event.windGustMph,
            lullMph: event.windLullMph,
            avg1mMph: event.windAvgMph,
            directionDeg: correctedDir,
            beaufortDescription: beaufortDescriptionForMph(prev.speedMph || event.windAvgMph),
            lastUpdatedMs: event.timestampMs,
          }));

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
            rainRateInHr: event.rainIntervalIn * 60,
            lightningCount: event.lightningCount,
            lightningAvgDistanceMi: event.lightningAvgDistanceMi,
            isRawObsSt: true,
            isVerifiedLive: true,
          };

          setObservations24h((prev) => {
            const cutoff = Date.now() - 24 * 3600_000;
            return [...prev.filter((o) => o.timestampMs >= cutoff), newObs];
          });

          if (p.alertsEnabled && event.windGustMph >= p.gustThresholdMph) {
            pushAlert(
              'gust_alert',
              'warning',
              'High Wind Gust Alert',
              `1-minute peak gust reached ${formatWindValue(event.windGustMph, p.windUnit)} ${windUnitLabel(p.windUnit)}.`
            );
          }
          break;
        }

        case 'evt_precip': {
          setLastPrecipOnsetMs(event.timestampMs);
          if (p.alertsEnabled) {
            pushAlert(
              'precip_onset',
              'watch',
              'Precipitation Onset Detected',
              'Tempest haptic sensor detected rain onset at your station.',
              10 * 60_000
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
              'Lightning Strike Detected',
              `Strike confirmed ${event.distanceMi.toFixed(1)} miles away (alert radius ${p.lightningAlertDistanceMi.toFixed(0)} mi).`,
              120_000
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
  }, [isConfigured, token, stationId, deviceId, pushAlert]);

  // Fetch Historical Charts whenever preset range changes or custom range is applied
  const fetchHistory = useCallback(
    async (override?: { range?: HistoryRange; startMs?: number; endMs?: number }) => {
      if (!isConfigured || !deviceId) return;
      const targetRange = override?.range ?? historyRange;
      const targetStartMs = override?.startMs ?? customStartMs;
      const targetEndMs = override?.endMs ?? customEndMs;

      setIsHistoryLoading(true);
      setHistoryError(null);
      try {
        const res =
          targetRange === HistoryRange.CUSTOM
            ? await weatherFlowClient.fetchDeviceHistoryWindow({
                token,
                startEpochSec: Math.floor(targetStartMs / 1000),
                endEpochSec: Math.floor(targetEndMs / 1000),
                deviceId,
                elevationMeters: prefsRef.current.stationConnection.elevationMeters,
                siteCalibration: prefsRef.current.siteCalibration,
              })
            : await weatherFlowClient.fetchDeviceHistory({
                token,
                range: targetRange,
                deviceId,
                elevationMeters: prefsRef.current.stationConnection.elevationMeters,
                siteCalibration: prefsRef.current.siteCalibration,
              });
        setHistoryChartPoints(res.chartPoints);
        setHistoryRawPoints(res.rawPoints);
      } catch (err) {
        setHistoryError(extractReadableErrorMessage(err));
      } finally {
        setIsHistoryLoading(false);
      }
    },
    [isConfigured, token, deviceId, stationId, historyRange, customStartMs, customEndMs]
  );

  useEffect(() => {
    if (activeTab === 'history' && isConfigured && historyRange !== HistoryRange.CUSTOM) {
      fetchHistory({ range: historyRange });
    }
  }, [activeTab, isConfigured, historyRange, fetchHistory]);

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
        interval: stormInterval,
        siteCalibration: preferences.siteCalibration,
        recentStrikes,
        lastPrecipOnsetMs,
      }),
    [observations24h, stormInterval, preferences.siteCalibration, recentStrikes, lastPrecipOnsetMs]
  );

  const isPressureFallWatchActive = stormSummary.pressureDelta3HrInHg <= -0.06;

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
        pressureInHg: o.pressureInHg > 20 ? o.pressureInHg : null,
        dewPointF: o.dewPointF,
      }));
  }, [observations24h, dashboardRoseWindow]);

  const analytics24h = useMemo(() => {
    const rawGusts = observations24h.map((o) => o.gustMph);
    const rawWinds = observations24h.map((o) => o.avgMph);
    const adjGusts: number[] = [];
    const adjWinds: number[] = [];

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
    }

    return {
      gustDistribution24h: computeWindDistribution(rawGusts),
      windDistribution24h: computeWindDistribution(rawWinds),
      peak24hGustMph: rawGusts.length > 0 ? Math.max(...rawGusts) : 0,
      peak24hWindMph: rawWinds.length > 0 ? Math.max(...rawWinds) : 0,
      adjustedGustDistribution24h: computeWindDistribution(adjGusts),
      adjustedWindDistribution24h: computeWindDistribution(adjWinds),
      adjustedPeak24hGustMph: adjGusts.length > 0 ? Math.max(...adjGusts) : 0,
      adjustedPeak24hWindMph: adjWinds.length > 0 ? Math.max(...adjWinds) : 0,
      sampleCount24h: observations24h.length,
    };
  }, [observations24h, preferences.openTerrainTrim, preferences.siteCalibration]);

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
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur-sm border-b border-[#DCE3EE] dark:border-[#1E293B]">
        <div className="max-w-[1100px] mx-auto px-4 h-14 flex items-center justify-between gap-8">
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
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1100px] mx-auto px-4 py-4 sm:py-5">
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
            recentSamples={recentSamples}
            stormSummary={stormSummary}
            streamStatus={streamStatus}
            dashboardRollingRosePoints={dashboardRollingRosePoints}
            dashboardRoseWindow={dashboardRoseWindow}
            isStormLoading={isStormLoading}
            isPressureFallWatchActive={isPressureFallWatchActive}
            todayCalibratedRainBaseIn={todayCalibratedRainBaseIn}
            gustDistribution24h={analytics24h.gustDistribution24h}
            windDistribution24h={analytics24h.windDistribution24h}
            peak24hGustMph={analytics24h.peak24hGustMph}
            peak24hWindMph={analytics24h.peak24hWindMph}
            adjustedGustDistribution24h={analytics24h.adjustedGustDistribution24h}
            adjustedWindDistribution24h={analytics24h.adjustedWindDistribution24h}
            adjustedPeak24hGustMph={analytics24h.adjustedPeak24hGustMph}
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
            onSelectRollingRoseWindow={setDashboardRoseWindow}
            onToggleBrowserNotifications={handleToggleBrowserNotifications}
            onUpdateOpenTerrainTrim={(trim) =>
              updatePreferences((prev) => ({ ...prev, openTerrainTrim: trim }))
            }
            onUpdateRainCalibrationTrim={(trim) =>
              updatePreferences((prev) => ({ ...prev, rainCalibrationTrim: trim }))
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
            isPressureFallWatchActive={isPressureFallWatchActive}
            onSelectInterval={setStormInterval}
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
            isPressureFallWatchActive={isPressureFallWatchActive}
            alertHistory={alertHistory}
            onUpdatePreferences={updatePreferences}
            onSelectUnit={(unit: WindUnit) =>
              updatePreferences((prev) => ({ ...prev, windUnit: unit }))
            }
            onTriggerTestAlert={() =>
              pushAlert(
                'test_alert',
                'watch',
                'Alert System Verified',
                `Monitoring gusts ≥ ${formatWindValue(preferences.gustThresholdMph, preferences.windUnit)} ${windUnitLabel(preferences.windUnit)} and lightning ≤ ${preferences.lightningAlertDistanceMi.toFixed(0)} mi.`,
                0
              )
            }
            onClearAlertHistory={() => setAlertHistory([])}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsScreen
            preferences={preferences}
            onUpdatePreferences={updatePreferences}
            onClearCredentials={() => {
              setPreferences((prev) => clearStoredCredentials(prev));
              setTelemetry(EMPTY_TELEMETRY);
              setObservations24h([]);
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
            onTriggerTestInAppAlert={() =>
              pushAlert(
                'test_alert',
                'watch',
                'Alert System Verified',
                `Monitoring gusts ≥ ${formatWindValue(preferences.gustThresholdMph, preferences.windUnit)} ${windUnitLabel(preferences.windUnit)} and lightning ≤ ${preferences.lightningAlertDistanceMi.toFixed(0)} mi.`,
                0
              )
            }
          />
        )}
      </main>
    </div>
  );
}
