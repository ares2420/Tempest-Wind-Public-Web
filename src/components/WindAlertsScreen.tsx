import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  CloudLightning,
  CloudRain,
  Copy,
  Download,
  Gauge,
  Minus,
  Plus,
  ShieldAlert,
  Trash2,
  Wind,
} from 'lucide-react';
import {
  FrontalRegime,
  InAppAlert,
  LiveWindTick,
  RapidWindGustSpike,
  StormObservation,
  StormSystemLifecycleStage,
  StormTelemetrySummary,
  SurfaceHazardRisk,
  TempestPreferences,
  UpperAirColumnData,
  WindAlertSource,
  WindTelemetry,
  WindUnit,
} from '../engine/types';
import { estimateOpenTerrainWind, getOpenWaterSectors } from '../engine/calibration';
import {
  classifyPrecipitationPhase,
  estimateSkyCover,
  isFrontalPassageRegime,
  surfaceHazardCompactLabel,
} from '../engine/meteorology';
import {
  clamp,
  convertWindFromMph,
  degreesToCardinal,
  formatNwsPeakStamp,
  formatTimeHMS,
  formatWindValue,
  windUnitLabel,
} from '../engine/units';
import {
  getNotificationPermission,
  requestBrowserNotificationPermission,
  sendBrowserNotification,
} from '../services/notifications';
import { UnitPillToggle } from './SegmentedControls';

interface WindAlertsScreenProps {
  preferences: TempestPreferences;
  telemetry: WindTelemetry;
  liveTick: LiveWindTick;
  stormSummary: StormTelemetrySummary;
  upperAirData?: UpperAirColumnData | null;
  observations24h: StormObservation[];
  rapidWindSpikes: RapidWindGustSpike[];
  isPressureFallWatchActive: boolean;
  alertHistory: InAppAlert[];
  onUpdatePreferences: (updater: (prev: TempestPreferences) => TempestPreferences) => void;
  onSelectUnit: (unit: WindUnit) => void;
  onTriggerTestAlert: () => void;
  onClearAlertHistory: () => void;
  onOpenSettings: () => void;
}

const GUST_MIN_MPH = 5;
const GUST_MAX_MPH = 60;
const GUST_SCALE_TICKS_MPH = [5, 10, 15, 20, 30, 45, 60];

const GUST_PRESETS_MPH = [
  { label: 'Breezy', mph: 10 },
  { label: 'Wind Advisory', mph: 15 },
  { label: 'High Wind Warning', mph: 30 },
  { label: 'Severe Gust', mph: 45 },
];

type AlertFilterCategory = 'all' | 'wind' | 'rain' | 'pressure' | 'lightning';

const ALERT_FILTER_OPTIONS: { id: AlertFilterCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'wind', label: 'Wind' },
  { id: 'rain', label: 'Rain' },
  { id: 'pressure', label: 'Pressure & Fronts' },
  { id: 'lightning', label: 'Lightning' },
];

function resolveAlertCategory(item: InAppAlert): Exclude<AlertFilterCategory, 'all'> | 'other' {
  const key = (item.eventKey ?? item.id ?? '').toLowerCase();
  const title = item.title.toLowerCase();

  if (key.includes('lightning') || title.includes('lightning') || title.includes('strike')) {
    return 'lightning';
  }
  if (
    key.includes('gust') ||
    key.includes('wind') ||
    key.includes('squall') ||
    key.includes('shear') ||
    title.includes('gust') ||
    title.includes('wind') ||
    key.includes('severe_convective') ||
    title.includes('tornadic') ||
    title.includes('squall') ||
    title.includes('shear')
  ) {
    return 'wind';
  }
  if (
    key.includes('active_system') ||
    key.includes('approaching') ||
    key.includes('frontal') ||
    key.includes('pressure') ||
    title.includes('active system') ||
    title.includes('approaching') ||
    title.includes('front') ||
    title.includes('boundary') ||
    title.includes('pressure') ||
    title.includes('baromet')
  ) {
    return 'pressure';
  }
  if (
    key.includes('rain') ||
    key.includes('precip') ||
    key.includes('fog') ||
    title.includes('rain') ||
    title.includes('precip') ||
    title.includes('fog') ||
    title.includes('snow') ||
    title.includes('sleet') ||
    title.includes('wintry') ||
    title.includes('freezing')
  ) {
    return 'rain';
  }
  return 'other';
}

export const WindAlertsScreen: React.FC<WindAlertsScreenProps> = ({
  preferences,
  telemetry,
  liveTick,
  stormSummary,
  upperAirData = null,
  observations24h,
  rapidWindSpikes,
  isPressureFallWatchActive,
  alertHistory,
  onUpdatePreferences,
  onSelectUnit,
  onTriggerTestAlert,
  onClearAlertHistory,
  onOpenSettings,
}) => {
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());
  const [alertFilter, setAlertFilter] = useState<AlertFilterCategory>('all');
  const [isGustLogExpanded, setIsGustLogExpanded] = useState(false);
  const [copiedNwsReport, setCopiedNwsReport] = useState(false);
  const {
    windUnit,
    alertsEnabled,
    browserNotificationsEnabled,
    severeConvectiveRiskEnabled,
    windAlertSource,
    gustThresholdMph,
    lightningAlertDistanceMi,
    openTerrainTrim,
    siteCalibration,
    stationConnection,
  } = preferences;

  const is10mAlertSource = windAlertSource !== WindAlertSource.RAW_SENSOR;

  const isConfigured = Boolean(
    preferences.personalAccessToken.trim() && stationConnection.deviceId
  );
  const isLiveData = telemetry.isVerifiedLive || liveTick.lastUpdatedMs > 0;
  const uLabel = windUnitLabel(windUnit);

  const clampedGustMph = clamp(Math.round(gustThresholdMph), GUST_MIN_MPH, GUST_MAX_MPH);
  const sliderPct = ((clampedGustMph - GUST_MIN_MPH) / (GUST_MAX_MPH - GUST_MIN_MPH)) * 100;

  const setGustThresholdMph = (nextMph: number) => {
    const safe = clamp(Math.round(nextMph), GUST_MIN_MPH, GUST_MAX_MPH);
    onUpdatePreferences((prev) => ({ ...prev, gustThresholdMph: safe }));
  };

  const liveEst = useMemo(
    () =>
      estimateOpenTerrainWind(
        liveTick.avg1mMph,
        liveTick.gustMph,
        liveTick.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      ),
    [liveTick, openTerrainTrim, siteCalibration]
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
        rainAccum12HrIn: stormSummary.rainAccum12HrIn,
        rawAvgWindMph: telemetry.windAvg1mMph,
        est10mAvgWindMph: liveEst.estSustainedMph,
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
        windDirectionDeg: telemetry.windDirectionDeg,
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
      stormSummary,
      liveEst.estSustainedMph,
      skyCover,
      siteCalibration,
      upperAirData,
    ]
  );

  const activePeakGustMph = Math.max(liveTick.gustMph, stormSummary.committedPeakGustMph);
  const activePeakIsLive =
    liveTick.lastUpdatedMs > 0 && liveTick.gustMph >= stormSummary.committedPeakGustMph;
  const activePeakDirDeg = activePeakIsLive
    ? liveTick.peakGustDirectionDeg ?? liveTick.directionDeg
    : stormSummary.peakGustDirectionDeg;
  const activePeakTimestampMs = activePeakIsLive
    ? liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs
    : stormSummary.peakGustTimestampMs;
  const activePeakStamp = formatNwsPeakStamp(
    activePeakDirDeg,
    activePeakTimestampMs,
    stationConnection.timezoneId
  );

  const stormFallback10mPeakMph = estimateOpenTerrainWind(
    stormSummary.avgWindMph,
    stormSummary.committedPeakGustMph,
    stormSummary.peakGustDirectionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  ).estPeakGustMph;
  const summary10mPeakMph =
    stormSummary.peak10mGustTimestampMs != null
      ? stormSummary.peak10mGustMph
      : stormFallback10mPeakMph;
  const summary10mPeakDirDeg =
    stormSummary.peak10mGustTimestampMs != null
      ? stormSummary.peak10mGustDirectionDeg
      : stormSummary.peakGustDirectionDeg;
  const summary10mPeakTsMs =
    stormSummary.peak10mGustTimestampMs ?? stormSummary.peakGustTimestampMs;
  const active10mPeakIsLive =
    liveTick.lastUpdatedMs > 0 && liveEst.estPeakGustMph >= summary10mPeakMph;
  const active10mPeakGustMph = Math.max(liveEst.estPeakGustMph, summary10mPeakMph);
  const active10mPeakDirDeg = active10mPeakIsLive
    ? liveTick.peakGustDirectionDeg ?? liveTick.directionDeg
    : summary10mPeakDirDeg;
  const active10mPeakTimestampMs = active10mPeakIsLive
    ? liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs
    : summary10mPeakTsMs;
  const active10mPeakStamp = formatNwsPeakStamp(
    active10mPeakDirDeg,
    active10mPeakTimestampMs,
    stationConnection.timezoneId
  );

  const primaryWindowPeakGustMph = is10mAlertSource ? active10mPeakGustMph : activePeakGustMph;
  const primaryWindowPeakDirDeg = is10mAlertSource ? active10mPeakDirDeg : activePeakDirDeg;
  const primaryWindowPeakStamp = is10mAlertSource ? active10mPeakStamp : activePeakStamp;

  const gustTriggered = alertsEnabled && isLiveData && primaryWindowPeakGustMph >= gustThresholdMph;
  const gustProgressPct = Math.min(
    100,
    (primaryWindowPeakGustMph / Math.max(1, gustThresholdMph)) * 100
  );

  const lightningTriggered =
    alertsEnabled &&
    stormSummary.hasConfirmedLightning &&
    stormSummary.closestStrikeMi != null &&
    stormSummary.closestStrikeMi <= lightningAlertDistanceMi;

  // 24h Peak Gust Threshold Log (backfilled from obs_st history + live 3s rapid_wind spikes,
  // filtered against the active Alert Source: 10m Adjusted by default or Raw Sensor)
  const thresholdGustLog = useMemo(() => {
    const cutoffMs = Date.now() - 24 * 3600_000;

    interface GustLogRow {
      id: string;
      timestampMs: number;
      directionDeg: number;
      rawGustMph: number;
      est10mGustMph: number;
      source: 'rapid_wind' | 'obs_st';
    }

    const qualifyingSpikeRows: GustLogRow[] = [];
    for (const spike of rapidWindSpikes) {
      if (spike.timestampMs < cutoffMs) continue;
      const est = estimateOpenTerrainWind(
        spike.avgMph,
        spike.gustMph,
        spike.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      const metricMph = is10mAlertSource ? est.estPeakGustMph : spike.gustMph;
      if (metricMph < clampedGustMph) continue;
      qualifyingSpikeRows.push({
        id: `rw_${spike.timestampMs}`,
        timestampMs: spike.timestampMs,
        directionDeg: spike.directionDeg,
        rawGustMph: spike.gustMph,
        est10mGustMph: est.estPeakGustMph,
        source: 'rapid_wind',
      });
    }

    const rows: GustLogRow[] = [...qualifyingSpikeRows];

    for (const obs of observations24h) {
      if (obs.timestampMs < cutoffMs) continue;
      const est = estimateOpenTerrainWind(
        obs.avgMph,
        obs.gustMph,
        obs.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      const metricMph = is10mAlertSource ? est.estPeakGustMph : obs.gustMph;
      if (metricMph < clampedGustMph) continue;

      // Prefer exact second-level rapid_wind timestamp when a live spike matches this 1-minute obs_st bucket
      const coveredByRapid = qualifyingSpikeRows.some(
        (s) => Math.abs(s.timestampMs - obs.timestampMs) <= 55_000 && s.rawGustMph >= obs.gustMph - 0.5
      );
      if (coveredByRapid) continue;

      rows.push({
        id: `obs_${obs.timestampMs}`,
        timestampMs: obs.timestampMs,
        directionDeg: obs.directionDeg,
        rawGustMph: obs.gustMph,
        est10mGustMph: est.estPeakGustMph,
        source: 'obs_st',
      });
    }

    rows.sort((a, b) => b.timestampMs - a.timestampMs);
    return rows;
  }, [
    observations24h,
    rapidWindSpikes,
    clampedGustMph,
    openTerrainTrim,
    siteCalibration,
    is10mAlertSource,
  ]);

  const formatLocalDateShort = (timestampMs: number): string => {
    const dt = new Date(timestampMs);
    if (stationConnection.timezoneId) {
      try {
        return new Intl.DateTimeFormat('en-US', {
          timeZone: stationConnection.timezoneId,
          month: 'short',
          day: 'numeric',
        }).format(dt);
      } catch {
        // Fallback below
      }
    }
    return dt.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  const formatLocalDateIso = (timestampMs: number): string => {
    const dt = new Date(timestampMs);
    if (stationConnection.timezoneId) {
      try {
        return new Intl.DateTimeFormat('en-CA', {
          timeZone: stationConnection.timezoneId,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(dt);
      } catch {
        // Fallback below
      }
    }
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };

  const todayDateKey = formatLocalDateIso(Date.now());

  const handleCopyNwsReport = async () => {
    const stationLabel = stationConnection.stationName || 'Tempest Station';
    const tzLabel = stationConnection.timezoneId || 'Local Time';
    const maxRaw = thresholdGustLog.reduce((best, r) => (r.rawGustMph > best.rawGustMph ? r : best), thresholdGustLog[0]);
    const max10m = thresholdGustLog.reduce((best, r) => (r.est10mGustMph > best.est10mGustMph ? r : best), thresholdGustLog[0]);

    const headerLines = [
      `NWS Peak Gust Threshold Report — ${stationLabel}`,
      `Window: Last 24 Hours | Alert Source: ${is10mAlertSource ? '10m Adjusted' : 'Raw Sensor'} | Threshold: >= ${formatWindValue(clampedGustMph, windUnit, 0)} ${uLabel} | Count: ${thresholdGustLog.length}`,
      `Timezone: ${tzLabel} | Generated: ${formatLocalDateIso(Date.now())} ${formatTimeHMS(Date.now(), stationConnection.timezoneId)}`,
    ];

    if (maxRaw && max10m) {
      headerLines.push(
        `Max Raw Gust: ${formatWindValue(maxRaw.rawGustMph, windUnit)} ${uLabel} ${formatNwsPeakStamp(maxRaw.directionDeg, maxRaw.timestampMs, stationConnection.timezoneId)}`,
        `Max 10m Open-Terrain Gust: ${formatWindValue(max10m.est10mGustMph, windUnit)} ${uLabel} ${formatNwsPeakStamp(max10m.directionDeg, max10m.timestampMs, stationConnection.timezoneId)}`
      );
    }

    headerLines.push('', 'Date       | Time (HH:MM:SS) | Dir        | Raw Gust   | 10m Open-Terrain');
    headerLines.push('-------------------------------------------------------------------------');

    const rowLines = thresholdGustLog.map((row) => {
      const dateStr = formatLocalDateIso(row.timestampMs);
      const timeStr = formatTimeHMS(row.timestampMs, stationConnection.timezoneId).padEnd(15, ' ');
      const dirStr = `${degreesToCardinal(row.directionDeg)} (${Math.round(row.directionDeg)}°)`.padEnd(10, ' ');
      const rawStr = `${formatWindValue(row.rawGustMph, windUnit)} ${uLabel}`.padEnd(10, ' ');
      const estStr = `${formatWindValue(row.est10mGustMph, windUnit)} ${uLabel}`;
      return `${dateStr} | ${timeStr} | ${dirStr} | ${rawStr} | ${estStr}`;
    });

    const reportText = [...headerLines, ...rowLines].join('\n');

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(reportText);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      const ta = document.createElement('textarea');
      ta.value = reportText;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }

    setCopiedNwsReport(true);
    window.setTimeout(() => setCopiedNwsReport(false), 2400);
  };

  const handleExportGustCsv = () => {
    const unitKey = uLabel.replace(/[^a-zA-Z0-9]/g, '');
    const headers = [
      'Timestamp_ISO',
      'Local_Date',
      'Local_Time_HMS',
      'Direction_Cardinal',
      'Direction_Deg',
      `Raw_Gust_${unitKey}`,
      `Open_Terrain_10m_Gust_${unitKey}`,
      'Source',
    ];
    const escapeCell = (val: string | number) => {
      const s = String(val);
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const lines = [
      headers.join(','),
      ...thresholdGustLog.map((row) =>
        [
          new Date(row.timestampMs).toISOString(),
          formatLocalDateIso(row.timestampMs),
          formatTimeHMS(row.timestampMs, stationConnection.timezoneId),
          degreesToCardinal(row.directionDeg),
          Math.round(row.directionDeg),
          convertWindFromMph(row.rawGustMph, windUnit).toFixed(1),
          convertWindFromMph(row.est10mGustMph, windUnit).toFixed(1),
          row.source,
        ]
          .map(escapeCell)
          .join(',')
      ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tempest-peak-gust-log-${todayDateKey}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const alertCategoryCounts = useMemo(() => {
    const counts: Record<AlertFilterCategory, number> = {
      all: alertHistory.length,
      wind: 0,
      rain: 0,
      pressure: 0,
      lightning: 0,
    };
    for (const item of alertHistory) {
      const cat = resolveAlertCategory(item);
      if (cat !== 'other') {
        counts[cat]++;
      }
    }
    return counts;
  }, [alertHistory]);

  const filteredAlertHistory = useMemo(() => {
    if (alertFilter === 'all') return alertHistory;
    return alertHistory.filter((item) => resolveAlertCategory(item) === alertFilter);
  }, [alertHistory, alertFilter]);

  const handleToggleBrowserNotifications = async () => {
    if (browserNotificationsEnabled) {
      onUpdatePreferences((prev) => ({ ...prev, browserNotificationsEnabled: false }));
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    setNotifPerm(perm);
    if (perm === 'granted') {
      onUpdatePreferences((prev) => ({ ...prev, browserNotificationsEnabled: true }));
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Wind Alerts
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Real-time gust threshold alerts, lightning proximity warnings, barometric fall watch &amp; browser push
          </p>
        </div>

        <div className="flex items-center gap-2">
          <UnitPillToggle selectedUnit={windUnit} onSelectUnit={onSelectUnit} />
          <button
            type="button"
            onClick={() => {
              onTriggerTestAlert();
              const rawPeakStr = `${formatWindValue(activePeakGustMph, windUnit)} ${uLabel}`;
              const est10mPeakStr = `${formatWindValue(active10mPeakGustMph, windUnit)} ${uLabel}`;
              const threshStr = `${formatWindValue(gustThresholdMph, windUnit, 0)} ${uLabel}`;
              sendBrowserNotification({
                title: 'Tempest Wind Alert Test',
                body: is10mAlertSource
                  ? `10m Peak Gust ${est10mPeakStr} (Raw ${rawPeakStr}) · 10m Adjusted threshold (${threshStr}) and lightning radius (${lightningAlertDistanceMi.toFixed(0)} mi) alerts are armed.`
                  : `Raw Peak Gust ${rawPeakStr} (10m ${est10mPeakStr}) · Raw Sensor threshold (${threshStr}) and lightning radius (${lightningAlertDistanceMi.toFixed(0)} mi) alerts are armed.`,
                tag: 'tempest_wind_test_alert',
                cooldownMs: 0,
                enabled: browserNotificationsEnabled,
              });
            }}
            className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
          >
            Send Test Alert
          </button>
        </div>
      </div>

      {!isConfigured && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-amber-950 dark:text-amber-100">
            Configure your WeatherFlow Personal Access Token in Settings so live rapid-wind gusts and lightning strikes can trigger real-time alerts.
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white dark:bg-amber-400 dark:text-slate-950 cursor-pointer"
          >
            Open Settings
          </button>
        </div>
      )}

      {/* Master Alert Delivery Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            {alertsEnabled ? (
              <Bell className="w-5 h-5 text-emerald-500 mt-0.5 shrink-0" />
            ) : (
              <BellOff className="w-5 h-5 text-slate-400 mt-0.5 shrink-0" />
            )}
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                In-App Alert Banners
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {alertsEnabled
                  ? 'Armed for live rapid-wind gusts, lightning strikes & rain onset'
                  : 'Paused — visual indicators remain active without alert banners'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdatePreferences((prev) => ({ ...prev, alertsEnabled: !prev.alertsEnabled }))
            }
            className={`px-3.5 py-1.5 rounded-full text-xs font-mono font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              alertsEnabled
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40'
                : 'bg-[#EEF2F7] dark:bg-[#1A2234] text-slate-500 dark:text-slate-400 border border-[#DCE3EE] dark:border-[#1E293B]'
            }`}
          >
            {alertsEnabled ? 'ARMED' : 'MUTED'}
          </button>
        </div>

        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <ShieldAlert
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                browserNotificationsEnabled ? 'text-sky-500' : 'text-amber-500'
              }`}
            />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Browser Push Notifications
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {notifPerm === 'unsupported'
                  ? 'Browser Web Notifications API is unavailable in this window'
                  : notifPerm === 'denied'
                  ? 'Blocked by browser permission settings'
                  : browserNotificationsEnabled
                  ? 'Desktop notifications active with cooldown deduplication'
                  : 'Optional desktop push alerts when tab is in background'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleBrowserNotifications}
            disabled={notifPerm === 'unsupported' || notifPerm === 'denied'}
            className={`px-3.5 py-1.5 rounded-full text-xs font-mono font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              browserNotificationsEnabled
                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                : 'bg-[#EEF2F7] dark:bg-[#1A2234] text-slate-700 dark:text-slate-300 border border-[#DCE3EE] dark:border-[#1E293B]'
            }`}
          >
            {browserNotificationsEnabled ? 'PUSH ON' : 'ENABLE'}
          </button>
        </div>
      </div>

      {/* Severe Convective & Tornadic Risk Toggle Row (Directly Below Master Alert Delivery Row) */}
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 flex items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <AlertTriangle
            className={`w-5 h-5 mt-0.5 shrink-0 ${
              stormSummary.severeConvective.active
                ? 'text-rose-500'
                : severeConvectiveRiskEnabled
                ? 'text-amber-500'
                : 'text-slate-400'
            }`}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Severe Convective &amp; Tornadic Risk
              </h2>
              {stormSummary.severeConvective.active && severeConvectiveRiskEnabled && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-500/45 whitespace-nowrap">
                  ⚠️ Elevated Tornadic Activity Risk — Check NWS
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Surface mesocyclone/inflow signature check (advises checking NWS Doppler radar)
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={severeConvectiveRiskEnabled}
          aria-label="Toggle Severe Convective and Tornadic Risk detection"
          onClick={() =>
            onUpdatePreferences((prev) => ({
              ...prev,
              severeConvectiveRiskEnabled: !prev.severeConvectiveRiskEnabled,
            }))
          }
          className={`inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1 rounded-full border text-xs font-mono font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            stormSummary.severeConvective.active && severeConvectiveRiskEnabled
              ? 'bg-rose-500/15 border-rose-500/45 text-rose-700 dark:text-rose-300'
              : severeConvectiveRiskEnabled
              ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
              : 'bg-[#EEF2F7] dark:bg-[#1A2234] border-[#DCE3EE] dark:border-[#1E293B] text-slate-500 dark:text-slate-400'
          }`}
        >
          <span>{severeConvectiveRiskEnabled ? 'ON' : 'OFF'}</span>
          <span
            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
              stormSummary.severeConvective.active && severeConvectiveRiskEnabled
                ? 'bg-rose-500'
                : severeConvectiveRiskEnabled
                ? 'bg-emerald-500'
                : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                severeConvectiveRiskEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Active Threshold Monitors & Sliders */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* High Wind Gust Alert Card */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <Wind className={`w-4 h-4 ${gustTriggered ? 'text-rose-500' : 'text-amber-500'}`} />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  High Wind Gust Threshold
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Triggers on 3-second rapid wind or 1-minute peak gust
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-mono font-bold ${
                gustTriggered
                  ? 'text-rose-600 dark:text-rose-400'
                  : alertsEnabled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400'
              }`}
            >
              {gustTriggered ? 'TRIGGERED' : alertsEnabled ? 'ARMED' : 'OFF'}
            </span>
          </div>

          {/* Alert Source Toggle: 10m Adjusted (Recommended) | Raw Sensor */}
          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
              Alert Source:
            </span>
            <div
              className="inline-flex w-full sm:w-auto p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B]"
              role="group"
              aria-label="Wind Alert Source"
            >
              <button
                type="button"
                onClick={() =>
                  onUpdatePreferences((prev) => ({
                    ...prev,
                    windAlertSource: WindAlertSource.ADJUSTED_10M,
                  }))
                }
                aria-pressed={is10mAlertSource}
                className={`flex-1 sm:flex-none px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  is10mAlertSource
                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                    : 'text-slate-500 dark:text-slate-400 border border-transparent hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                10m Adjusted (Recommended)
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdatePreferences((prev) => ({
                    ...prev,
                    windAlertSource: WindAlertSource.RAW_SENSOR,
                  }))
                }
                aria-pressed={!is10mAlertSource}
                className={`flex-1 sm:flex-none px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  !is10mAlertSource
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/40'
                    : 'text-slate-500 dark:text-slate-400 border border-transparent hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Raw Sensor
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3 flex flex-col justify-between">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Threshold</div>
              <div className="mt-1 flex items-center justify-between gap-1.5">
                <button
                  type="button"
                  onClick={() => setGustThresholdMph(clampedGustMph - 1)}
                  disabled={clampedGustMph <= GUST_MIN_MPH}
                  aria-label="Decrease gust threshold by 1 mph"
                  className="w-7 h-7 rounded-lg flex items-center justify-center bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 active:scale-95 disabled:opacity-40 transition-all shrink-0 cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <div className="text-base sm:text-lg font-mono-tabular font-bold text-amber-600 dark:text-amber-400 text-center leading-tight whitespace-nowrap">
                  {formatWindValue(clampedGustMph, windUnit, 0)}{' '}
                  <span className="text-xs font-semibold">{uLabel}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setGustThresholdMph(clampedGustMph + 1)}
                  disabled={clampedGustMph >= GUST_MAX_MPH}
                  aria-label="Increase gust threshold by 1 mph"
                  className="w-7 h-7 rounded-lg flex items-center justify-center bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 active:scale-95 disabled:opacity-40 transition-all shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div
              className={`rounded-xl p-3 border transition-colors ${
                !is10mAlertSource
                  ? 'bg-amber-500/8 dark:bg-amber-950/25 border-amber-500/45'
                  : 'bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border-[#E6ECF5] dark:border-[#1E293B]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase tracking-wider text-slate-500">Live Gust</span>
                {!is10mAlertSource && (
                  <span className="text-[9px] font-mono font-bold uppercase text-amber-600 dark:text-amber-400">
                    Active
                  </span>
                )}
              </div>
              <div className="text-lg font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {isLiveData ? `${formatWindValue(liveTick.gustMph, windUnit)} ${uLabel}` : '--'}
              </div>
            </div>
            <div
              className={`rounded-xl p-3 border transition-colors ${
                is10mAlertSource
                  ? 'bg-sky-500/8 dark:bg-sky-950/25 border-sky-500/45'
                  : 'bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border-[#E6ECF5] dark:border-[#1E293B]'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase tracking-wider text-slate-500">
                  10m Est Gust
                </span>
                {is10mAlertSource && (
                  <span className="text-[9px] font-mono font-bold uppercase text-sky-600 dark:text-sky-400">
                    Active
                  </span>
                )}
              </div>
              <div className="text-lg font-mono-tabular font-bold text-sky-600 dark:text-sky-400 mt-0.5">
                {isLiveData ? `${formatWindValue(liveEst.estPeakGustMph, windUnit)} ${uLabel}` : '--'}
              </div>
            </div>
          </div>

          {/* Live Threshold Progress Bar */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mb-1.5">
              <span>
                {is10mAlertSource ? '10m Peak Gust: ' : 'Raw Peak Gust: '}
                {isLiveData
                  ? is10mAlertSource
                    ? `${formatWindValue(active10mPeakGustMph, windUnit)} ${uLabel} (Raw ${formatWindValue(activePeakGustMph, windUnit)} ${uLabel}) · ${primaryWindowPeakStamp || degreesToCardinal(primaryWindowPeakDirDeg)}`
                    : `${formatWindValue(activePeakGustMph, windUnit)} ${uLabel} (10m ${formatWindValue(active10mPeakGustMph, windUnit)} ${uLabel}) · ${primaryWindowPeakStamp || degreesToCardinal(primaryWindowPeakDirDeg)}`
                  : '--'}
              </span>
              <span>{isLiveData ? `${Math.round(gustProgressPct)}% of trigger` : '--'}</span>
            </div>
            <div className="w-full h-2 rounded-full bg-[#EEF2F7] dark:bg-[#0B0F17] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  gustTriggered
                    ? 'bg-rose-500'
                    : gustProgressPct >= 75
                    ? 'bg-amber-500'
                    : 'bg-sky-500'
                }`}
                style={{ width: `${isLiveData ? Math.max(2, gustProgressPct) : 0}%` }}
              />
            </div>
          </div>

          {/* High-Contrast Graduated Threshold Slider (5-60 mph) + Quick Presets */}
          <div className="pt-3 border-t border-[#E6ECF5] dark:border-[#1E293B] space-y-4">
            <div className="pt-7 pb-1">
              {/* Track + Floating Live Value Badge + Native Accessible Range Input */}
              <div className="relative h-6 flex items-center">
                {/* Live Floating Value Badge above thumb */}
                <div
                  className="pointer-events-none absolute -top-7 z-10 flex flex-col items-center"
                  style={{
                    left: `calc(${sliderPct}% + ${11 - sliderPct * 0.22}px)`,
                    transform: `translateX(${-clamp(sliderPct, 10, 90)}%)`,
                  }}
                >
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono-tabular font-bold bg-slate-900 text-amber-400 dark:bg-amber-400 dark:text-slate-950 shadow-sm whitespace-nowrap">
                    {formatWindValue(clampedGustMph, windUnit, 0)} {uLabel}
                  </span>
                </div>

                {/* High-contrast background track rail */}
                <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 border border-slate-300/80 dark:border-slate-700 overflow-hidden relative">
                  {/* Filled active gradient up to thumb */}
                  <div
                    className="h-full rounded-full transition-[width] duration-75"
                    style={{
                      width: `${sliderPct}%`,
                      background:
                        'linear-gradient(90deg, #0EA5E9 0%, #F59E0B 55%, #EF4444 100%)',
                    }}
                  />
                </div>

                {/* Native interactive range slider layered transparently on top */}
                <input
                  type="range"
                  min={GUST_MIN_MPH}
                  max={GUST_MAX_MPH}
                  step={1}
                  value={clampedGustMph}
                  onChange={(e) => setGustThresholdMph(Number(e.target.value))}
                  className="absolute inset-0 w-full h-full tempest-graduated-slider z-20"
                  aria-label="High wind gust alert threshold"
                />
              </div>

              {/* Graduated Tick Marks & Numeric Scale Labels aligned directly underneath track */}
              <div className="relative h-7 mt-0.5 select-none">
                {GUST_SCALE_TICKS_MPH.map((tickMph) => {
                  const pct =
                    ((tickMph - GUST_MIN_MPH) / (GUST_MAX_MPH - GUST_MIN_MPH)) * 100;
                  const isActiveTick = clampedGustMph === tickMph;
                  const tickDisplay = Math.round(convertWindFromMph(tickMph, windUnit));
                  return (
                    <button
                      key={tickMph}
                      type="button"
                      onClick={() => setGustThresholdMph(tickMph)}
                      style={{
                        left: `calc(${pct}% + ${11 - pct * 0.22}px)`,
                      }}
                      className="absolute top-0 -translate-x-1/2 flex flex-col items-center group cursor-pointer"
                      aria-label={`Set threshold to ${tickDisplay} ${uLabel}`}
                    >
                      <span
                        className={`w-[1.5px] transition-colors ${
                          isActiveTick
                            ? 'h-2.5 bg-amber-500'
                            : 'h-2 bg-slate-400 dark:bg-slate-500 group-hover:bg-sky-500'
                        }`}
                      />
                      <span
                        className={`text-[10px] font-mono-tabular mt-0.5 leading-none transition-colors ${
                          isActiveTick
                            ? 'font-bold text-amber-600 dark:text-amber-400'
                            : 'font-medium text-slate-500 dark:text-slate-400 group-hover:text-slate-900 dark:group-hover:text-slate-100'
                        }`}
                      >
                        {tickDisplay}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Practical Wind Gust Preset Pills */}
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
              {GUST_PRESETS_MPH.map((preset) => {
                const active = clampedGustMph === preset.mph;
                return (
                  <button
                    key={preset.mph}
                    type="button"
                    onClick={() => setGustThresholdMph(preset.mph)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300 font-semibold'
                        : 'bg-[#F4F6FA] dark:bg-[#0B0F17] border-[#DCE3EE] dark:border-[#1E293B] text-slate-600 dark:text-slate-300 hover:border-slate-400'
                    }`}
                  >
                    {preset.label} ({Math.round(convertWindFromMph(preset.mph, windUnit))} {uLabel})
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Lightning & Weather Watches Card */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2">
              <CloudLightning
                className={`w-4 h-4 ${lightningTriggered ? 'text-rose-500' : 'text-amber-500'}`}
              />
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Lightning &amp; Storm Watches
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Confirmed evt_strike distance guard, barometric drop &amp; precipitation onset
                </p>
              </div>
            </div>
            <span
              className={`text-xs font-mono font-bold ${
                lightningTriggered
                  ? 'text-rose-600 dark:text-rose-400'
                  : alertsEnabled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400'
              }`}
            >
              {lightningTriggered ? 'STRIKE ALERT' : alertsEnabled ? 'ARMED' : 'OFF'}
            </span>
          </div>

          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300 font-medium">
                Lightning Alert Radius
              </span>
              <span className="font-mono-tabular font-bold text-rose-600 dark:text-rose-400">
                ≤ {lightningAlertDistanceMi.toFixed(0)} mi
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={40}
              step={1}
              value={lightningAlertDistanceMi}
              onChange={(e) =>
                onUpdatePreferences((prev) => ({
                  ...prev,
                  lightningAlertDistanceMi: Number(e.target.value),
                }))
              }
              className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
              aria-label="Lightning alert radius in miles"
            />
            <div className="flex justify-between text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
              <span>
                Closest:{' '}
                {stormSummary.closestStrikeMi != null
                  ? `${stormSummary.closestStrikeMi.toFixed(1)} mi`
                  : 'None'}
              </span>
              <span>Strikes ({stormSummary.interval}): {stormSummary.lightningStrikeCount}</span>
            </div>
          </div>

          {/* Secondary Automatic Watches */}
          <div className="space-y-2">
            {stormSummary.severeConvective.active && (
              <WatchRow
                icon={<ShieldAlert className="w-3.5 h-3.5 text-rose-500" />}
                label="⚠️ Elevated Tornadic Activity Risk — Check NWS"
                value="Check NWS Radar Now"
                active
              />
            )}
            {stormSummary.tropicalStormWatch.active && (
              <WatchRow
                icon={<AlertTriangle className="w-3.5 h-3.5 text-rose-500" />}
                label="Tropical / Rapid-Deepening Watch"
                value={
                  stormSummary.tropicalStormWatch.severity === 'hurricane_gale'
                    ? 'Hurricane / Gale Force'
                    : 'Tropical Storm Force'
                }
                active
              />
            )}
            <WatchRow
              icon={<Gauge className="w-3.5 h-3.5 text-indigo-500" />}
              label="System & Pressure Watch (3h ≤ −0.03 & 1h ≤ −0.01 inHg)"
              value={
                stormSummary.observations.length === 0
                  ? '—'
                  : stormSummary.stormLifecycle.stage ===
                      StormSystemLifecycleStage.ACTIVE_SYSTEM_BREAK ||
                    stormSummary.stormLifecycle.stage ===
                      StormSystemLifecycleStage.ACTIVE_PRECIPITATION
                  ? 'Active System'
                  : stormSummary.stormLifecycle.stage ===
                    StormSystemLifecycleStage.APPROACHING_SYSTEM
                  ? `Approaching (${stormSummary.pressureDelta3HrInHg.toFixed(2)} inHg/3h)`
                  : stormSummary.approachingSystem.highPressureRelaxing
                  ? 'High Pressure Relaxing'
                  : 'Clear'
              }
              active={
                stormSummary.stormLifecycle.stage ===
                  StormSystemLifecycleStage.ACTIVE_SYSTEM_BREAK ||
                stormSummary.stormLifecycle.stage ===
                  StormSystemLifecycleStage.ACTIVE_PRECIPITATION ||
                stormSummary.stormLifecycle.stage ===
                  StormSystemLifecycleStage.APPROACHING_SYSTEM ||
                isPressureFallWatchActive
              }
            />
            <WatchRow
              icon={<Wind className="w-3.5 h-3.5 text-amber-500" />}
              label="Squall Line / Gusty & Frontal Detector"
              value={
                stormSummary.squallLine.active
                  ? 'Squall Line / Gust Front'
                  : stormSummary.gustyConditions.lowLevelShearWatchActive
                  ? 'Low-Level Shear Watch'
                  : stormSummary.downslopeWarming.active
                  ? 'Downslope Warming (Foehn / Chinook)'
                  : stormSummary.seaLakeBreeze.active
                  ? 'Sea / Lake Breeze Front'
                  : isFrontalPassageRegime(stormSummary.frontalBoundary.regime)
                  ? stormSummary.frontalBoundary.label
                  : stormSummary.gustyConditions.active
                  ? `Gusty (${stormSummary.gustyConditions.gustFactor.toFixed(1)}×)`
                  : stormSummary.frontalBoundary.regime === FrontalRegime.RIDGE_RETURN_FLOW
                  ? 'Ridge Axis / Return Flow'
                  : 'Steady'
              }
              active={
                stormSummary.squallLine.active ||
                stormSummary.gustyConditions.lowLevelShearWatchActive ||
                stormSummary.downslopeWarming.active ||
                stormSummary.seaLakeBreeze.active ||
                stormSummary.gustyConditions.active ||
                isFrontalPassageRegime(stormSummary.frontalBoundary.regime)
              }
            />
            <WatchRow
              icon={<CloudRain className="w-3.5 h-3.5 text-sky-500" />}
              label="Active Precipitation (Raw Sensor)"
              value={
                stormSummary.liveRainRateInHr > 0.0005
                  ? `${stormSummary.liveRainRateInHr.toFixed(2)} in/hr`
                  : stormSummary.isHapticPrecipOnsetActive || stormSummary.hasRecentRain10m
                  ? 'Recent Rain (≤10m)'
                  : 'Dry'
              }
              active={
                stormSummary.isActiveHapticRain ||
                stormSummary.isHapticPrecipOnsetActive ||
                stormSummary.liveRainRateInHr > 0.0005
              }
            />
            <WatchRow
              icon={<AlertTriangle className="w-3.5 h-3.5 text-amber-500" />}
              label="Surface Hazard (Black Ice / Frost)"
              value={
                phaseAnalysis.surfaceHazard === SurfaceHazardRisk.NONE
                  ? phaseAnalysis.isActiveFog
                    ? 'Active Fog'
                    : 'Clear'
                  : surfaceHazardCompactLabel(phaseAnalysis.surfaceHazard)
              }
              active={phaseAnalysis.surfaceHazard !== SurfaceHazardRisk.NONE || phaseAnalysis.isActiveFog}
            />
            {getOpenWaterSectors(siteCalibration, 5).length > 0 && (
              <WatchRow
                icon={<Wind className="w-3.5 h-3.5 text-cyan-500" />}
                label="Waterfront (Sea/Lake Breeze & Lake-Effect)"
                value={
                  phaseAnalysis.lakeEffectSnowRisk || stormSummary.lakeEffectSnow.active
                    ? '❄️ Lake-Effect Snow Band Risk'
                    : stormSummary.seaLakeBreeze.active
                    ? 'Sea / Lake Breeze Front'
                    : 'Armed'
                }
                active={
                  Boolean(phaseAnalysis.lakeEffectSnowRisk) ||
                  stormSummary.lakeEffectSnow.active ||
                  stormSummary.seaLakeBreeze.active
                }
              />
            )}
            {(siteCalibration.detectedMaxRidgeReliefMeters ?? 0) >= 228.6 && (
              <WatchRow
                icon={<Wind className="w-3.5 h-3.5 text-amber-500" />}
                label="Mountain Downslope (Foehn / Chinook)"
                value={
                  stormSummary.downslopeWarming.active
                    ? 'Downslope Warming Active'
                    : 'Armed'
                }
                active={stormSummary.downslopeWarming.active}
              />
            )}
          </div>
        </div>
      </div>

      {/* Collapsible NWS Peak Gust Threshold Log (Collapsed by Default with + / − Pill) */}
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
        <div className="flex items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Wind
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                thresholdGustLog.length > 0 ? 'text-amber-500' : 'text-slate-400'
              }`}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  NWS Peak Gust Threshold Log
                </h3>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono-tabular font-semibold border whitespace-nowrap ${
                    thresholdGustLog.length > 0
                      ? 'bg-amber-500/12 border-amber-500/40 text-amber-700 dark:text-amber-300'
                      : 'bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border-[#DCE3EE] dark:border-[#1E293B] text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {isLiveData
                    ? `${thresholdGustLog.length} ${is10mAlertSource ? '10m' : 'raw'} ${thresholdGustLog.length === 1 ? 'gust' : 'gusts'} ≥ ${formatWindValue(clampedGustMph, windUnit, 0)} ${uLabel} (24h)`
                    : '--'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                Every {is10mAlertSource ? '10m adjusted' : 'raw sensor'} threshold-exceeding gust from 24h obs_st history &amp; live rapid_wind spikes (no 60-min dedup cooldown)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsGustLogExpanded((prev) => !prev)}
            aria-expanded={isGustLogExpanded}
            aria-label={
              isGustLogExpanded
                ? 'Collapse NWS Peak Gust Threshold Log'
                : 'Expand NWS Peak Gust Threshold Log'
            }
            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-600 dark:hover:text-sky-400 transition-colors shrink-0 cursor-pointer"
          >
            {isGustLogExpanded ? (
              <Minus className="w-4 h-4" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
          </button>
        </div>

        {isGustLogExpanded && (
          <div className="mt-4 pt-3.5 border-t border-[#E6ECF5] dark:border-[#1E293B] space-y-3">
            {/* Action Bar: 1-Tap Copy NWS Report & Download Gust CSV */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                {thresholdGustLog.length > 0
                  ? `Showing ${thresholdGustLog.length} threshold-exceeding ${thresholdGustLog.length === 1 ? 'gust' : 'gusts'} (newest first)`
                  : `Threshold: ≥ ${formatWindValue(clampedGustMph, windUnit, 0)} ${uLabel}`}
              </span>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyNwsReport}
                  disabled={thresholdGustLog.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950 hover:opacity-90 disabled:opacity-40 transition-opacity cursor-pointer whitespace-nowrap"
                >
                  {copiedNwsReport ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy NWS Report</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleExportGustCsv}
                  disabled={thresholdGustLog.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-800 dark:text-slate-100 hover:border-sky-500 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Gust CSV</span>
                </button>
              </div>
            </div>

            {thresholdGustLog.length === 0 ? (
              <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-5 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400 text-center">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  {isLiveData
                    ? `No gusts ≥ ${formatWindValue(clampedGustMph, windUnit, 0)} ${uLabel} recorded in the last 24 hours.`
                    : 'Connect a station in Settings to populate the 24-hour NWS Peak Gust Threshold Log.'}
                </span>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#E6ECF5] dark:border-[#1E293B]">
                <div className="max-h-[360px] overflow-y-auto">
                  <table className="min-w-[440px] w-full border-collapse text-left">
                    <thead className="sticky top-0 z-10 bg-[#F4F6FA] dark:bg-[#0B0F17] border-b border-[#E6ECF5] dark:border-[#1E293B]">
                      <tr className="text-[10.5px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">
                          Exact Timestamp (HH:MM:SS)
                        </th>
                        <th className="px-3 py-2 font-semibold whitespace-nowrap">
                          Direction (DEG / CARD)
                        </th>
                        <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">
                          Raw Gust
                        </th>
                        <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">
                          10m Open-Terrain Gust
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6ECF5] dark:divide-[#1E293B] bg-white dark:bg-[#111827]">
                      {thresholdGustLog.map((row) => {
                        const rowDateIso = formatLocalDateIso(row.timestampMs);
                        const isToday = rowDateIso === todayDateKey;
                        return (
                          <tr
                            key={row.id}
                            className="hover:bg-[#F8FAFC] dark:hover:bg-[#0B0F17]/50 transition-colors"
                          >
                            <td className="px-3 py-2 font-mono-tabular text-xs text-slate-800 dark:text-slate-100 align-middle whitespace-nowrap">
                              <span>
                                {formatTimeHMS(row.timestampMs, stationConnection.timezoneId)}
                              </span>
                              {!isToday && (
                                <span className="ml-1.5 text-[10.5px] text-slate-400 dark:text-slate-500">
                                  ({formatLocalDateShort(row.timestampMs)})
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono-tabular text-xs font-semibold text-slate-700 dark:text-slate-200 align-middle whitespace-nowrap">
                              <span className="text-slate-500 dark:text-slate-400 font-normal">
                                {Math.round(row.directionDeg)}° /{' '}
                              </span>
                              <span>{degreesToCardinal(row.directionDeg)}</span>
                            </td>
                            <td className="px-3 py-2 font-mono-tabular text-xs font-bold text-amber-600 dark:text-amber-400 text-right align-middle whitespace-nowrap">
                              {formatWindValue(row.rawGustMph, windUnit)}{' '}
                              <span className="text-[10px] font-semibold opacity-80">{uLabel}</span>
                            </td>
                            <td className="px-3 py-2 font-mono-tabular text-xs font-bold text-sky-600 dark:text-sky-400 text-right align-middle whitespace-nowrap">
                              {formatWindValue(row.est10mGustMph, windUnit)}{' '}
                              <span className="text-[10px] font-semibold opacity-80">{uLabel}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Persisted & Backfilled Recent Alert Log */}
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Recent Alert Log
              </h3>
              {alertHistory.length > 0 && (
                <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                  ({filteredAlertHistory.length}
                  {alertFilter !== 'all' ? ` / ${alertHistory.length}` : ''})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              12h obs_st history backfill &amp; live alerts persisted per station (newest 200 events · 60-min deduplication)
            </p>
          </div>
          {alertHistory.length > 0 && (
            <button
              type="button"
              onClick={onClearAlertHistory}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        {/* Alert Category Filter Pills */}
        <div
          className="flex flex-wrap items-center gap-1.5 mb-3"
          role="tablist"
          aria-label="Filter recent alert log by category"
        >
          {ALERT_FILTER_OPTIONS.map((opt) => {
            const active = alertFilter === opt.id;
            const count = alertCategoryCounts[opt.id];
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setAlertFilter(opt.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-sky-600 text-white border-sky-600 dark:bg-sky-400 dark:text-slate-950 dark:border-sky-400 font-semibold'
                    : 'bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border-[#DCE3EE] dark:border-[#1E293B] text-slate-600 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                }`}
              >
                {opt.label}
                {count > 0 && (
                  <span
                    className={`ml-1 font-mono-tabular text-[10px] ${
                      active ? 'opacity-90' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {alertHistory.length === 0 ? (
          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-6 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>No alerts triggered in the last 12 hours. Click &ldquo;Send Test Alert&rdquo; above to verify delivery.</span>
          </div>
        ) : filteredAlertHistory.length === 0 ? (
          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-5 flex flex-wrap items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              No{' '}
              {ALERT_FILTER_OPTIONS.find((o) => o.id === alertFilter)?.label ?? ''}{' '}
              alerts in the current log.
            </span>
            <button
              type="button"
              onClick={() => setAlertFilter('all')}
              className="text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
            >
              Show All
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#E6ECF5] dark:divide-[#1E293B] max-h-[520px] overflow-y-auto pr-1">
            {filteredAlertHistory.map((item) => {
              const dt = new Date(item.timestampMs);
              const isToday = dt.toDateString() === new Date().toDateString();
              const timeLabel = isToday
                ? dt.toLocaleTimeString([], {
                    hour: 'numeric',
                    minute: '2-digit',
                    second: '2-digit',
                  })
                : dt.toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  });

              return (
                <div key={item.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`font-semibold ${
                          item.level === 'warning'
                            ? 'text-rose-600 dark:text-rose-400'
                            : item.level === 'watch'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-sky-600 dark:text-sky-400'
                        }`}
                      >
                        {item.title}
                      </span>
                      {item.source === 'backfill' && (
                        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-500">
                          12h History
                        </span>
                      )}
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 mt-0.5 leading-snug break-words">
                      {item.message}
                    </p>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-slate-400 whitespace-nowrap shrink-0">
                    {timeLabel}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const WatchRow: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: string;
  active: boolean;
}> = ({ icon, label, value, active }) => (
  <div className="flex items-start sm:items-center justify-between gap-2.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-3 py-2 text-xs">
    <div className="flex items-start sm:items-center gap-2 min-w-0">
      <span className="shrink-0 mt-0.5 sm:mt-0">{icon}</span>
      <span className="text-[11px] sm:text-xs text-slate-700 dark:text-slate-300 leading-snug break-words sm:truncate">
        {label}
      </span>
    </div>
    <span
      className={`font-mono-tabular text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 ${
        active ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'
      }`}
    >
      {value}
    </span>
  </div>
);
