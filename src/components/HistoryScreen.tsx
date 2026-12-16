import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Droplets,
  RefreshCw,
  Wind,
} from 'lucide-react';
import {
  HistoryPoint,
  HistoryRange,
  RapidWindGustSpike,
  TempestPreferences,
  WindRoseMetric,
  WindUnit,
} from '../engine/types';
import {
  adjustHistoryPointsForOpenTerrain,
  computeHistoryOpenTerrainSummary,
  estimateOpenTerrainWind,
} from '../engine/calibration';
import {
  convertWindFromMph,
  degreesToCardinal,
  formatTimeHMS,
  formatWindValue,
  mbToInHg,
  windUnitLabel,
} from '../engine/units';
import { CompassScalePillToggle, UnitPillToggle } from './SegmentedControls';
import {
  PressureDewPointChart,
  RainAccumulationChart,
  WindHistoryChart,
} from './TelemetryCharts';
import { WindRoseCard } from './WindRoseCard';
import { aggregateHistoryPoints } from '../services/weatherFlow';

interface HistoryScreenProps {
  preferences: TempestPreferences;
  activeRange: HistoryRange;
  customStartMs: number;
  customEndMs: number;
  chartPoints: HistoryPoint[];
  rawPoints: HistoryPoint[];
  rapidWindSpikes?: RapidWindGustSpike[];
  isLoading: boolean;
  error: string | null;
  onSelectRange: (range: HistoryRange) => void;
  onApplyCustomRange: (startMs: number, endMs: number) => void;
  onRefresh: () => void;
  onSelectUnit: (unit: WindUnit) => void;
  onOpenSettings: () => void;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalDateTimeInputValue(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatLocalCsvTimestamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function formatDateSlug(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatShortWindowLabel(startMs: number, endMs: number): string {
  const opts: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  };
  return `${new Date(startMs).toLocaleString([], opts)} – ${new Date(endMs).toLocaleString([], opts)}`;
}

function csvEscape(val: string | number): string {
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function slugifyStationName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'tempest';
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  preferences,
  activeRange,
  customStartMs,
  customEndMs,
  chartPoints,
  rawPoints,
  rapidWindSpikes = [],
  isLoading,
  error,
  onSelectRange,
  onApplyCustomRange,
  onRefresh,
  onSelectUnit,
  onOpenSettings,
}) => {
  const [show10m, setShow10m] = useState(preferences.isCompass10mMode);
  const [show10mOverlay, setShow10mOverlay] = useState(true);
  const [isWindChartExpanded, setIsWindChartExpanded] = useState(false);
  const [windPage, setWindPage] = useState(1);
  const [windPageSize, setWindPageSize] = useState<number>(50);
  const [rainPage, setRainPage] = useState(1);
  const [rainPageSize, setRainPageSize] = useState<number>(50);
  const [showGustLog, setShowGustLog] = useState(false);
  const [gustThresholdSource, setGustThresholdSource] = useState<'raw' | '10m'>('raw');
  const [gustGroupInterval, setGustGroupInterval] = useState<'1m' | '5m' | '15m'>('1m');
  const [nwsCopied, setNwsCopied] = useState(false);
  const [startInput, setStartInput] = useState<string>(() =>
    toLocalDateTimeInputValue(customStartMs)
  );
  const [endInput, setEndInput] = useState<string>(() => toLocalDateTimeInputValue(customEndMs));
  const [rangeValidationError, setRangeValidationError] = useState<string | null>(null);

  useEffect(() => {
    setStartInput(toLocalDateTimeInputValue(customStartMs));
    setEndInput(toLocalDateTimeInputValue(customEndMs));
  }, [customStartMs, customEndMs]);

  useEffect(() => {
    setWindPage(1);
  }, [activeRange, rawPoints.length, windPageSize]);

  useEffect(() => {
    setRainPage(1);
  }, [activeRange, rawPoints.length, rainPageSize]);

  const {
    windUnit,
    openTerrainTrim,
    rainCalibrationTrim,
    gustThresholdMph,
    siteCalibration,
    stationConnection,
  } = preferences;

  const isConfigured = Boolean(
    preferences.personalAccessToken.trim() && stationConnection.deviceId
  );

  const openChartPoints = useMemo(
    () => adjustHistoryPointsForOpenTerrain(chartPoints, openTerrainTrim, siteCalibration, true),
    [chartPoints, openTerrainTrim, siteCalibration]
  );

  const displayedChartPoints = useMemo(() => {
    if (!show10m) return chartPoints;
    return openChartPoints;
  }, [chartPoints, openChartPoints, show10m]);

  const displayedRawPoints = useMemo(() => {
    if (!show10m) return rawPoints;
    return adjustHistoryPointsForOpenTerrain(rawPoints, openTerrainTrim, siteCalibration, true);
  }, [rawPoints, show10m, openTerrainTrim, siteCalibration]);

  // Higher-resolution raw & 10m open datasets for expanded Daily Wind Trends inspection
  const expandedRawWindPoints = useMemo(
    () => aggregateHistoryPoints(rawPoints, 96),
    [rawPoints]
  );

  const expandedOpenWindPoints = useMemo(
    () =>
      adjustHistoryPointsForOpenTerrain(
        expandedRawWindPoints,
        openTerrainTrim,
        siteCalibration,
        true
      ),
    [expandedRawWindPoints, openTerrainTrim, siteCalibration]
  );

  const rawSummary = useMemo(() => {
    if (rawPoints.length === 0) {
      return { avgMph: 0, peakGustMph: 0, rawRainIn: 0, calRainIn: 0 };
    }
    let sumAvg = 0;
    let peakGust = 0;
    let rawRain = 0;
    let calRainBase = 0;
    for (const p of rawPoints) {
      sumAvg += p.avgMph;
      if (p.gustMph > peakGust) peakGust = p.gustMph;
      rawRain += p.rawRainIn;
      calRainBase += p.calibratedRainBaseIn;
    }
    return {
      avgMph: sumAvg / rawPoints.length,
      peakGustMph: peakGust,
      rawRainIn: rawRain,
      calRainIn: calRainBase * rainCalibrationTrim,
    };
  }, [rawPoints, rainCalibrationTrim]);

  const openSummary = useMemo(
    () => computeHistoryOpenTerrainSummary(rawPoints, openTerrainTrim, siteCalibration, true),
    [rawPoints, openTerrainTrim, siteCalibration]
  );

  const uLabel = windUnitLabel(windUnit);
  const rangeDisplayLabel =
    activeRange === HistoryRange.CUSTOM
      ? formatShortWindowLabel(customStartMs, customEndMs)
      : activeRange;

  // Descending observation rows shared base (newest first)
  const descRawPoints = useMemo(() => [...rawPoints].reverse(), [rawPoints]);

  // Pagination for Historical Wind Observations card
  const totalObsRows = descRawPoints.length;
  const windTotalPages = Math.max(1, Math.ceil(totalObsRows / windPageSize));
  const safeWindPage = Math.min(windPage, windTotalPages);
  const windStartIdx = (safeWindPage - 1) * windPageSize;

  const paginatedWindRows = useMemo(() => {
    if (descRawPoints.length === 0) return [];
    const slice = descRawPoints.slice(windStartIdx, windStartIdx + windPageSize);
    return slice.map((pt) => {
      const est = estimateOpenTerrainWind(
        pt.avgMph,
        pt.gustMph,
        pt.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      return {
        timestampMs: pt.timestampMs,
        directionDeg: pt.directionDeg,
        rawAvgMph: pt.avgMph,
        openAvgMph: est.estSustainedMph,
        rawGustMph: pt.gustMph,
        openGustMph: est.estPeakGustMph,
      };
    });
  }, [descRawPoints, windStartIdx, windPageSize, openTerrainTrim, siteCalibration]);

  // Pagination for Historical Rain Comparison card
  const rainTotalPages = Math.max(1, Math.ceil(totalObsRows / rainPageSize));
  const safeRainPage = Math.min(rainPage, rainTotalPages);
  const rainStartIdx = (safeRainPage - 1) * rainPageSize;

  const paginatedRainRows = useMemo(() => {
    if (descRawPoints.length === 0) return [];
    const slice = descRawPoints.slice(rainStartIdx, rainStartIdx + rainPageSize);
    return slice.map((pt) => {
      const seaLevelInHg =
        pt.pressureInHg != null && Number.isFinite(pt.pressureInHg) && pt.pressureInHg > 15
          ? pt.pressureInHg
          : pt.stationPressureMb != null && Number.isFinite(pt.stationPressureMb)
          ? mbToInHg(pt.stationPressureMb)
          : null;
      const rawRainIn = pt.rawRainIn;
      const calibratedRainIn = pt.calibratedRainBaseIn * rainCalibrationTrim;
      const diffIn = calibratedRainIn - rawRainIn;
      return {
        timestampMs: pt.timestampMs,
        rawRainIn,
        calibratedRainIn,
        diffIn,
        seaLevelPressureInHg: seaLevelInHg,
      };
    });
  }, [descRawPoints, rainStartIdx, rainPageSize, rainCalibrationTrim]);

  const formatTableDate = (ms: number): string => {
    const dt = new Date(ms);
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

  const formatCompactTimeHM = (ms: number): string => {
    const dt = new Date(ms);
    if (stationConnection.timezoneId) {
      try {
        return new Intl.DateTimeFormat('en-US', {
          timeZone: stationConnection.timezoneId,
          hour: 'numeric',
          minute: '2-digit',
        }).format(dt);
      } catch {
        // Fallback below
      }
    }
    return dt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };

  const formatRainInches = (val: number): string =>
    val > 0 && val < 0.01 ? `${val.toFixed(3)} in` : `${val.toFixed(2)} in`;

  const formatRainDiff = (diff: number): string => {
    const abs = Math.abs(diff);
    const sign = diff < -0.00005 ? '-' : '+';
    return abs > 0.00005 && abs < 0.01
      ? `${sign}${abs.toFixed(3)} in`
      : `${sign}${abs.toFixed(2)} in`;
  };

  // Alert-Level Gusts (scans every un-downsampled 1-min obs_st + live rapid_wind spikes in active timeframe)
  const alertLevelGusts = useMemo(() => {
    interface AlertGustRow {
      id: string;
      timestampMs: number;
      directionDeg: number;
      rawAvgMph: number;
      rawGustMph: number;
      openAvgMph: number;
      openGustMph: number;
      source: 'rapid_wind' | 'obs_st';
    }

    const nowMs = Date.now();
    let windowStartMs = 0;
    let windowEndMs = nowMs + 60_000;
    if (activeRange === HistoryRange.CUSTOM) {
      windowStartMs = customStartMs;
      windowEndMs = customEndMs;
    } else if (activeRange === HistoryRange.HOURS_24) {
      windowStartMs = nowMs - 24 * 3600_000;
    } else if (activeRange === HistoryRange.DAYS_7) {
      windowStartMs = nowMs - 7 * 24 * 3600_000;
    } else if (activeRange === HistoryRange.DAYS_30) {
      windowStartMs = nowMs - 30 * 24 * 3600_000;
    }

    const thresholdMph = gustThresholdMph;
    const qualifyingSpikes: AlertGustRow[] = [];

    for (const spike of rapidWindSpikes) {
      if (spike.timestampMs < windowStartMs || spike.timestampMs > windowEndMs) continue;
      const est = estimateOpenTerrainWind(
        spike.avgMph,
        spike.gustMph,
        spike.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      const metricMph = gustThresholdSource === 'raw' ? spike.gustMph : est.estPeakGustMph;
      if (metricMph < thresholdMph) continue;
      qualifyingSpikes.push({
        id: `rw_${spike.timestampMs}`,
        timestampMs: spike.timestampMs,
        directionDeg: spike.directionDeg,
        rawAvgMph: spike.avgMph,
        rawGustMph: spike.gustMph,
        openAvgMph: est.estSustainedMph,
        openGustMph: est.estPeakGustMph,
        source: 'rapid_wind',
      });
    }

    const allQualifying: AlertGustRow[] = [...qualifyingSpikes];

    for (const pt of rawPoints) {
      const est = estimateOpenTerrainWind(
        pt.avgMph,
        pt.gustMph,
        pt.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      const metricMph = gustThresholdSource === 'raw' ? pt.gustMph : est.estPeakGustMph;
      if (metricMph < thresholdMph) continue;

      // Prefer exact second-level rapid_wind spike when it matches this 1-minute obs_st record
      const coveredByRapid = qualifyingSpikes.some(
        (s) => Math.abs(s.timestampMs - pt.timestampMs) <= 55_000 && s.rawGustMph >= pt.gustMph - 0.5
      );
      if (coveredByRapid) continue;

      allQualifying.push({
        id: `obs_${pt.timestampMs}`,
        timestampMs: pt.timestampMs,
        directionDeg: pt.directionDeg,
        rawAvgMph: pt.avgMph,
        rawGustMph: pt.gustMph,
        openAvgMph: est.estSustainedMph,
        openGustMph: est.estPeakGustMph,
        source: 'obs_st',
      });
    }

    if (gustGroupInterval === '1m') {
      allQualifying.sort((a, b) => b.timestampMs - a.timestampMs);
      return allQualifying;
    }

    const bucketMs = gustGroupInterval === '5m' ? 5 * 60_000 : 15 * 60_000;
    const buckets = new Map<number, AlertGustRow>();
    for (const row of allQualifying) {
      const key = Math.floor(row.timestampMs / bucketMs);
      const existing = buckets.get(key);
      if (!existing) {
        buckets.set(key, row);
      } else {
        const rowScore = gustThresholdSource === 'raw' ? row.rawGustMph : row.openGustMph;
        const existingScore =
          gustThresholdSource === 'raw' ? existing.rawGustMph : existing.openGustMph;
        if (rowScore > existingScore || (rowScore === existingScore && row.timestampMs > existing.timestampMs)) {
          buckets.set(key, row);
        }
      }
    }

    return Array.from(buckets.values()).sort((a, b) => b.timestampMs - a.timestampMs);
  }, [
    rawPoints,
    rapidWindSpikes,
    activeRange,
    customStartMs,
    customEndMs,
    gustThresholdMph,
    gustThresholdSource,
    gustGroupInterval,
    openTerrainTrim,
    siteCalibration,
  ]);

  const handleApplyCustom = () => {
    setRangeValidationError(null);
    const parsedStart = new Date(startInput).getTime();
    const parsedEnd = new Date(endInput).getTime();
    if (!Number.isFinite(parsedStart) || !Number.isFinite(parsedEnd)) {
      setRangeValidationError('Please enter valid Start and End dates/times.');
      return;
    }
    if (parsedEnd <= parsedStart) {
      setRangeValidationError('End Date/Time must be later than Start Date/Time.');
      return;
    }
    const maxSpanMs = 365 * 24 * 3600_000;
    if (parsedEnd - parsedStart > maxSpanMs) {
      setRangeValidationError('Custom date range cannot exceed 365 days.');
      return;
    }
    onApplyCustomRange(parsedStart, parsedEnd);
  };

  const buildCsvFilename = (suffix: string): string => {
    const stationSlug = slugifyStationName(stationConnection.stationName);
    const dateTag =
      activeRange === HistoryRange.CUSTOM
        ? `${formatDateSlug(customStartMs)}-to-${formatDateSlug(customEndMs)}`
        : `${activeRange}-${formatDateSlug(Date.now())}`;
    return `${stationSlug}-${suffix}-${dateTag}.csv`;
  };

  const downloadCsv = (filename: string, lines: string[]) => {
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    if (rawPoints.length === 0) return;

    const headers = [
      'Timestamp (Local)',
      `Raw Wind Avg (${uLabel})`,
      `Raw Wind Gust (${uLabel})`,
      `Raw Wind Lull (${uLabel})`,
      `10m Adjusted Wind Avg (${uLabel})`,
      `10m Adjusted Wind Gust (${uLabel})`,
      'Wind Direction (deg)',
      'Cardinal Direction',
      'Raw Rain (in)',
      'Calibrated Rain (in)',
      'Temperature (°F)',
      'Relative Humidity (%)',
      'Station Pressure (inHg)',
      'Solar Radiation (W/m²)',
    ];

    const lines: string[] = [headers.map(csvEscape).join(',')];

    for (const pt of rawPoints) {
      const est = estimateOpenTerrainWind(
        pt.avgMph,
        pt.gustMph,
        pt.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      const rawAvg = convertWindFromMph(pt.avgMph, windUnit).toFixed(2);
      const rawGust = convertWindFromMph(pt.gustMph, windUnit).toFixed(2);
      const rawLull = convertWindFromMph(pt.lullMph, windUnit).toFixed(2);
      const adjAvg = convertWindFromMph(est.estSustainedMph, windUnit).toFixed(2);
      const adjGust = convertWindFromMph(est.estPeakGustMph, windUnit).toFixed(2);
      const dirDeg = Math.round(pt.directionDeg);
      const cardinal = degreesToCardinal(dirDeg);
      const rawRain = pt.rawRainIn.toFixed(4);
      const calRain = (pt.calibratedRainBaseIn * rainCalibrationTrim).toFixed(4);
      const temp = pt.airTempF != null && Number.isFinite(pt.airTempF) ? pt.airTempF.toFixed(1) : '';
      const rh =
        pt.relativeHumidityPct != null && Number.isFinite(pt.relativeHumidityPct)
          ? String(Math.round(pt.relativeHumidityPct))
          : '';
      const stPressInHg =
        pt.stationPressureMb != null && Number.isFinite(pt.stationPressureMb)
          ? mbToInHg(pt.stationPressureMb).toFixed(2)
          : pt.pressureInHg != null && Number.isFinite(pt.pressureInHg)
          ? pt.pressureInHg.toFixed(2)
          : '';
      const solar =
        pt.solarRadiationWm2 != null && Number.isFinite(pt.solarRadiationWm2)
          ? String(Math.round(pt.solarRadiationWm2))
          : '';

      lines.push(
        [
          formatLocalCsvTimestamp(pt.timestampMs),
          rawAvg,
          rawGust,
          rawLull,
          adjAvg,
          adjGust,
          dirDeg,
          cardinal,
          rawRain,
          calRain,
          temp,
          rh,
          stPressInHg,
          solar,
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    downloadCsv(buildCsvFilename('history'), lines);
  };

  const handleExportWindCsv = () => {
    if (descRawPoints.length === 0) return;

    const headers = [
      'Timestamp (Local)',
      'Cardinal Direction',
      'Wind Direction (deg)',
      `Raw Avg (${uLabel})`,
      `10m Avg (${uLabel})`,
      `Raw Gust (${uLabel})`,
      `10m Gust (${uLabel})`,
      `Raw Lull (${uLabel})`,
    ];

    const lines: string[] = [headers.map(csvEscape).join(',')];

    for (const pt of descRawPoints) {
      const est = estimateOpenTerrainWind(
        pt.avgMph,
        pt.gustMph,
        pt.directionDeg,
        openTerrainTrim,
        siteCalibration,
        true
      );
      const dirDeg = Math.round(pt.directionDeg);
      lines.push(
        [
          formatLocalCsvTimestamp(pt.timestampMs),
          degreesToCardinal(dirDeg),
          dirDeg,
          convertWindFromMph(pt.avgMph, windUnit).toFixed(2),
          convertWindFromMph(est.estSustainedMph, windUnit).toFixed(2),
          convertWindFromMph(pt.gustMph, windUnit).toFixed(2),
          convertWindFromMph(est.estPeakGustMph, windUnit).toFixed(2),
          convertWindFromMph(pt.lullMph, windUnit).toFixed(2),
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    downloadCsv(buildCsvFilename('wind-observations'), lines);
  };

  const handleExportRainCsv = () => {
    if (descRawPoints.length === 0) return;

    const headers = [
      'Timestamp (Local)',
      'Raw Rain (in)',
      'Cal. Est. (in)',
      'Diff (in)',
      'Pressure (inHg)',
      'Gauge Trim',
    ];

    const lines: string[] = [headers.map(csvEscape).join(',')];

    for (const pt of descRawPoints) {
      const rawRain = pt.rawRainIn;
      const calRain = pt.calibratedRainBaseIn * rainCalibrationTrim;
      const diff = calRain - rawRain;
      const pressInHg =
        pt.pressureInHg != null && Number.isFinite(pt.pressureInHg) && pt.pressureInHg > 15
          ? pt.pressureInHg.toFixed(2)
          : pt.stationPressureMb != null && Number.isFinite(pt.stationPressureMb)
          ? mbToInHg(pt.stationPressureMb).toFixed(2)
          : '';
      lines.push(
        [
          formatLocalCsvTimestamp(pt.timestampMs),
          rawRain.toFixed(4),
          calRain.toFixed(4),
          `${diff >= 0 ? '+' : ''}${diff.toFixed(4)}`,
          pressInHg,
          rainCalibrationTrim.toFixed(2),
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    downloadCsv(buildCsvFilename('rain-comparison'), lines);
  };

  const formatLocalDateIso = (ms: number): string => {
    const dt = new Date(ms);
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
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  };

  const handleCopyNwsGustLog = async () => {
    if (alertLevelGusts.length === 0) return;

    const stationLabel = stationConnection.stationName || 'Tempest Station';
    const tzLabel = stationConnection.timezoneId || 'Local Time';
    const thresholdText = `${gustThresholdSource === 'raw' ? 'Raw' : '10m Open'} >= ${formatWindValue(gustThresholdMph, windUnit, 0)} ${uLabel}`;
    const groupLabel =
      gustGroupInterval === '1m'
        ? 'All 1-Min'
        : gustGroupInterval === '5m'
        ? '5m Peak Buckets'
        : '15m Peak Buckets';

    const maxRaw = alertLevelGusts.reduce(
      (best, r) => (r.rawGustMph > best.rawGustMph ? r : best),
      alertLevelGusts[0]
    );
    const max10m = alertLevelGusts.reduce(
      (best, r) => (r.openGustMph > best.openGustMph ? r : best),
      alertLevelGusts[0]
    );

    const headerLines = [
      `NWS Storm Spotter Gust Report — ${stationLabel}`,
      `Window: ${rangeDisplayLabel} | Filter: ${thresholdText} | Grouping: ${groupLabel} | Events: ${alertLevelGusts.length}`,
      `Timezone: ${tzLabel} | Generated: ${formatLocalDateIso(Date.now())} ${formatTimeHMS(Date.now(), stationConnection.timezoneId)}`,
      `Peak Raw Gust: ${formatWindValue(maxRaw.rawGustMph, windUnit)} ${uLabel} ${degreesToCardinal(maxRaw.directionDeg)} (${Math.round(maxRaw.directionDeg)}°) @ ${formatTableDate(maxRaw.timestampMs)}, ${formatTimeHMS(maxRaw.timestampMs, stationConnection.timezoneId)}`,
      `Peak 10m Open Gust: ${formatWindValue(max10m.openGustMph, windUnit)} ${uLabel} ${degreesToCardinal(max10m.directionDeg)} (${Math.round(max10m.directionDeg)}°) @ ${formatTableDate(max10m.timestampMs)}, ${formatTimeHMS(max10m.timestampMs, stationConnection.timezoneId)}`,
      '',
      'Timestamp                | Dir       | Raw Avg    | Raw Gust   | 10m Avg    | 10m Gust',
      '------------------------------------------------------------------------------------------',
    ];

    const rowLines = alertLevelGusts.map((row) => {
      const tsStr = `${formatTableDate(row.timestampMs)}, ${formatTimeHMS(row.timestampMs, stationConnection.timezoneId)}`.padEnd(24, ' ');
      const dirStr = `${degreesToCardinal(row.directionDeg)} ${Math.round(row.directionDeg)}°`.padEnd(9, ' ');
      const rAvg = `${formatWindValue(row.rawAvgMph, windUnit)} ${uLabel}`.padEnd(10, ' ');
      const rGust = `${formatWindValue(row.rawGustMph, windUnit)} ${uLabel}`.padEnd(10, ' ');
      const oAvg = `${formatWindValue(row.openAvgMph, windUnit)} ${uLabel}`.padEnd(10, ' ');
      const oGust = `${formatWindValue(row.openGustMph, windUnit)} ${uLabel}`;
      return `${tsStr} | ${dirStr} | ${rAvg} | ${rGust} | ${oAvg} | ${oGust}`;
    });

    const reportText = [...headerLines, ...rowLines].join('\n');

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(reportText);
      } else {
        throw new Error('Clipboard unavailable');
      }
    } catch {
      const ta = document.createElement('textarea');
      ta.value = reportText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } catch {
        // Ignore clipboard fallback error
      }
      document.body.removeChild(ta);
    }

    setNwsCopied(true);
    window.setTimeout(() => setNwsCopied(false), 2000);
  };

  const handleExportAlertGustCsv = () => {
    if (alertLevelGusts.length === 0) return;

    const headers = [
      'Timestamp (Local)',
      'Cardinal Direction',
      'Direction (deg)',
      `Raw Avg (${uLabel})`,
      `Raw Gust (${uLabel})`,
      `10m Open Avg (${uLabel})`,
      `10m Open Gust (${uLabel})`,
      'Source',
      'Filter',
      'Grouping',
    ];

    const filterStr = `${gustThresholdSource === 'raw' ? 'Raw' : '10m'} >= ${formatWindValue(gustThresholdMph, windUnit, 0)} ${uLabel}`;
    const groupStr =
      gustGroupInterval === '1m' ? 'All 1-Min' : gustGroupInterval === '5m' ? '5m' : '15m';

    const lines: string[] = [headers.map(csvEscape).join(',')];

    for (const row of alertLevelGusts) {
      lines.push(
        [
          formatLocalCsvTimestamp(row.timestampMs),
          degreesToCardinal(row.directionDeg),
          Math.round(row.directionDeg),
          convertWindFromMph(row.rawAvgMph, windUnit).toFixed(2),
          convertWindFromMph(row.rawGustMph, windUnit).toFixed(2),
          convertWindFromMph(row.openAvgMph, windUnit).toFixed(2),
          convertWindFromMph(row.openGustMph, windUnit).toFixed(2),
          row.source,
          filterStr,
          groupStr,
        ]
          .map(csvEscape)
          .join(',')
      );
    }

    downloadCsv(buildCsvFilename('alert-level-gusts'), lines);
  };

  const rangeOptions: HistoryRange[] = [
    HistoryRange.HOURS_24,
    HistoryRange.DAYS_7,
    HistoryRange.DAYS_30,
    HistoryRange.CUSTOM,
  ];

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            History &amp; Trends
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Device observation history with WMO 10m open-terrain overlay &amp; gauge-calibrated rain
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]">
            {rangeOptions.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRangeValidationError(null);
                  onSelectRange(r);
                }}
                className={`px-3 py-1 rounded-full text-xs font-mono font-bold transition-colors cursor-pointer ${
                  activeRange === r
                    ? 'bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <CompassScalePillToggle is10mMode={show10m} onSelect10mMode={setShow10m} />
          <UnitPillToggle selectedUnit={windUnit} onSelectUnit={onSelectUnit} />

          <button
            type="button"
            onClick={onRefresh}
            disabled={!isConfigured || isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={rawPoints.length === 0 || isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950 hover:opacity-90 disabled:opacity-45 transition-opacity cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Compact Custom Date Range Selector Bar */}
      {activeRange === HistoryRange.CUSTOM && (
        <div className="rounded-2xl bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] px-4 py-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 self-center mr-1">
              <Calendar className="w-4 h-4 text-sky-500 shrink-0" />
              <span>Custom Window</span>
            </div>

            <label className="flex flex-col gap-1 min-w-[180px] flex-1 sm:flex-initial">
              <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Start Date/Time
              </span>
              <input
                type="datetime-local"
                value={startInput}
                onChange={(e) => {
                  setStartInput(e.target.value);
                  setRangeValidationError(null);
                }}
                className="rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </label>

            <label className="flex flex-col gap-1 min-w-[180px] flex-1 sm:flex-initial">
              <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                End Date/Time
              </span>
              <input
                type="datetime-local"
                value={endInput}
                onChange={(e) => {
                  setEndInput(e.target.value);
                  setRangeValidationError(null);
                }}
                className="rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </label>

            <button
              type="button"
              onClick={handleApplyCustom}
              disabled={!isConfigured || isLoading}
              className="px-4 py-1.5 h-[34px] rounded-lg text-xs font-semibold bg-sky-600 text-white hover:bg-sky-700 dark:bg-sky-400 dark:text-slate-950 dark:hover:bg-sky-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {isLoading ? 'Loading…' : 'Apply Range'}
            </button>
          </div>

          {rangeValidationError ? (
            <p className="text-xs text-rose-600 dark:text-rose-400 mt-2">{rangeValidationError}</p>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
              Spans longer than 5 days automatically chunk WeatherFlow API queries and merge observations chronologically.
            </p>
          )}
        </div>
      )}

      {!isConfigured && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-amber-950 dark:text-amber-100">
            Configure your WeatherFlow Personal Access Token in Settings to query 24h, 7d, 30d, and custom date ranges.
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

      {error && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label={`Peak Gust (${show10m ? '10m Est' : 'Raw'})`}
          value={
            rawPoints.length > 0
              ? `${formatWindValue(show10m ? openSummary.estPeakGustMph : rawSummary.peakGustMph, windUnit)} ${uLabel}`
              : '--'
          }
          sub={
            rawPoints.length > 0 && show10m
              ? `${openSummary.peakGustDeltaVsRawMph >= 0 ? '+' : ''}${formatWindValue(openSummary.peakGustDeltaVsRawMph, windUnit)} ${uLabel} vs raw`
              : `${rangeDisplayLabel}`
          }
          accent="text-amber-600 dark:text-amber-400"
        />
        <KpiCard
          label={`Mean Wind (${show10m ? '10m Est' : 'Raw'})`}
          value={
            rawPoints.length > 0
              ? `${formatWindValue(show10m ? openSummary.estAvgWindMph : rawSummary.avgMph, windUnit)} ${uLabel}`
              : '--'
          }
          sub={rawPoints.length > 0 ? `${rawPoints.length.toLocaleString()} observations` : 'No data yet'}
          accent="text-sky-600 dark:text-sky-400"
        />
        <KpiCard
          label="Raw Haptic Rain"
          value={rawPoints.length > 0 ? `${rawSummary.rawRainIn.toFixed(2)} in` : '--'}
          sub="Direct obs_st[12] register"
        />
        <KpiCard
          label="Calibrated Rain"
          value={rawPoints.length > 0 ? `${rawSummary.calRainIn.toFixed(2)} in` : '--'}
          sub={`Gauge trim ×${rainCalibrationTrim.toFixed(2)}`}
          accent="text-emerald-600 dark:text-emerald-400"
        />
      </div>

      {/* Main Daily Wind Trends Chart: Raw Backyard + Simultaneous 10m Open-Terrain Overlay */}
      <WindHistoryChart
        points={chartPoints}
        expandedPoints={expandedRawWindPoints}
        overlayPoints={openChartPoints}
        expandedOverlayPoints={expandedOpenWindPoints}
        showOverlay={show10mOverlay}
        unit={windUnit}
        thresholdMph={gustThresholdMph}
        title={`Daily Wind Trends (${rangeDisplayLabel})`}
        expandable
        isExpanded={isWindChartExpanded}
        onToggleExpand={() => setIsWindChartExpanded((prev) => !prev)}
        isLoading={isLoading}
        headerControls={
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShow10mOverlay((prev) => !prev)}
              aria-pressed={show10mOverlay}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                show10mOverlay
                  ? 'bg-purple-500/15 border-purple-500 text-purple-700 dark:bg-purple-500/20 dark:border-purple-400 dark:text-purple-200'
                  : 'bg-[#EEF2F7] dark:bg-[#1A2234] border-[#DCE3EE] dark:border-[#1E293B] text-slate-600 dark:text-slate-400 hover:border-purple-400 hover:text-purple-600 dark:hover:text-purple-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full transition-colors ${
                  show10mOverlay ? 'bg-purple-500 dark:bg-purple-400' : 'bg-slate-400 dark:bg-slate-500'
                }`}
              />
              10m Open Overlay
            </button>
            <UnitPillToggle selectedUnit={windUnit} onSelectUnit={onSelectUnit} />
          </div>
        }
      />

      {/* Pressure & Dew Point + Rain Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <PressureDewPointChart points={displayedChartPoints} isLoading={isLoading} />
        <RainAccumulationChart
          points={displayedChartPoints}
          rainCalibrationTrim={rainCalibrationTrim}
          isLoading={isLoading}
        />
      </div>

      {/* Historical Wind Rose */}
      <WindRoseCard
        points={displayedRawPoints}
        unit={windUnit}
        title={`Historical Wind Rose (${rangeDisplayLabel})`}
        windowSubtitle={`${show10m ? '10m Open-Terrain Estimated' : 'Raw Sensor'} peak gust bearings`}
        metric={WindRoseMetric.GUST}
        isLoading={isLoading}
      />

      {/* Split Historical Logs: Two Responsive Cards (Desktop Side-by-Side, Mobile Stacked) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Left / Top Card: Historical Wind Observations */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 space-y-3.5 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500/12 border border-amber-500/25 flex items-center justify-center shrink-0 mt-0.5">
                <Wind className="w-4 h-4 text-amber-500" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Historical Wind Observations
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  {totalObsRows > 0
                    ? `Showing ${(windStartIdx + 1).toLocaleString()}–${Math.min(
                        windStartIdx + windPageSize,
                        totalObsRows
                      ).toLocaleString()} of ${totalObsRows.toLocaleString()} • newest first`
                    : `Active timeframe: ${rangeDisplayLabel}`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Compact Gust Log Toggle Switch (OFF by default) */}
              <button
                type="button"
                role="switch"
                aria-checked={showGustLog}
                aria-label="Toggle Alert-Level Gusts log"
                onClick={() => setShowGustLog((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  showGustLog
                    ? 'bg-amber-500/15 border-amber-500/45 text-amber-700 dark:text-amber-300'
                    : 'bg-[#EEF2F7] dark:bg-[#1A2234] border-[#DCE3EE] dark:border-[#1E293B] text-slate-600 dark:text-slate-300 hover:border-amber-500/50'
                }`}
              >
                <span>Gust Log</span>
                <span
                  className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                    showGustLog ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white shadow-xs transition-transform ${
                      showGustLog ? 'translate-x-3.5' : 'translate-x-0.5'
                    }`}
                  />
                </span>
              </button>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Rows</span>
                <select
                  value={windPageSize}
                  onChange={(e) => setWindPageSize(Number(e.target.value))}
                  aria-label="Wind observations rows per page"
                  className="rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] px-2 py-1 text-xs font-mono-tabular text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>

              <button
                type="button"
                onClick={handleExportWindCsv}
                disabled={totalObsRows === 0 || isLoading}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950 hover:opacity-90 disabled:opacity-45 transition-opacity whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Export Wind CSV
              </button>
            </div>
          </div>

          {isLoading && paginatedWindRows.length === 0 ? (
            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Loading historical wind observations for {rangeDisplayLabel}…
            </div>
          ) : paginatedWindRows.length === 0 ? (
            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {isConfigured
                ? 'No wind observations available in the selected timeframe.'
                : 'Connect your Tempest station in Settings to populate historical wind observations.'}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-[#E6ECF5] dark:border-[#1E293B]">
                <div className="max-h-[460px] overflow-y-auto">
                  <table className="w-full border-collapse text-left">
                    <thead className="sticky top-0 z-10 bg-[#F4F6FA] dark:bg-[#0B0F17] border-b border-[#E6ECF5] dark:border-[#1E293B]">
                      <tr className="text-[10px] sm:text-[10.5px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="px-2 sm:px-3 py-2.5 font-semibold whitespace-nowrap">
                          Timestamp
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold whitespace-nowrap">Dir</th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          Raw Avg
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          10m Avg
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          Raw Gust
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          10m Gust
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6ECF5] dark:divide-[#1E293B] bg-white dark:bg-[#111827] text-xs sm:text-sm font-mono-tabular">
                      {paginatedWindRows.map((row) => (
                        <tr
                          key={row.timestampMs}
                          className="hover:bg-[#F8FAFC] dark:hover:bg-[#0B0F17]/50 transition-colors"
                        >
                          <td className="px-2 sm:px-3 py-2 text-slate-800 dark:text-slate-100 whitespace-nowrap">
                            <span className="text-slate-400 dark:text-slate-500 mr-1">
                              {formatTableDate(row.timestampMs)}
                            </span>
                            <span className="sm:hidden">
                              {formatCompactTimeHM(row.timestampMs)}
                            </span>
                            <span className="hidden sm:inline">
                              {formatTimeHMS(row.timestampMs, stationConnection.timezoneId)}
                            </span>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            <span className="font-semibold">
                              {degreesToCardinal(row.directionDeg)}
                            </span>
                            <span className="hidden sm:inline text-slate-400 dark:text-slate-500 text-xs">
                              {' '}
                              {Math.round(row.directionDeg)}°
                            </span>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {formatWindValue(row.rawAvgMph, windUnit)}
                            <span className="text-[10px] text-slate-400 ml-0.5">{uLabel}</span>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-sky-600 dark:text-sky-400 font-semibold whitespace-nowrap">
                            {formatWindValue(row.openAvgMph, windUnit)}
                            <span className="text-[10px] opacity-80 ml-0.5">{uLabel}</span>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-amber-600 dark:text-amber-400 font-semibold whitespace-nowrap">
                            {formatWindValue(row.rawGustMph, windUnit)}
                            <span className="text-[10px] opacity-80 ml-0.5">{uLabel}</span>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-amber-700 dark:text-amber-300 font-bold whitespace-nowrap">
                            {formatWindValue(row.openGustMph, windUnit)}
                            <span className="text-[10px] opacity-80 ml-0.5">{uLabel}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Wind Table Pagination Footer */}
              {windTotalPages > 1 && (
                <TablePaginationFooter
                  currentPage={safeWindPage}
                  totalPages={windTotalPages}
                  onSelectPage={setWindPage}
                />
              )}
            </>
          )}
        </div>

        {/* Right / Bottom Card: Historical Rain Comparison */}
        <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 space-y-3.5 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-sky-500/12 border border-sky-500/25 flex items-center justify-center shrink-0 mt-0.5">
                <Droplets className="w-4 h-4 text-sky-500" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Historical Rain Comparison
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  {totalObsRows > 0
                    ? `Raw Haptic vs. Gauge Est. • newest first (${(rainStartIdx + 1).toLocaleString()}–${Math.min(
                        rainStartIdx + rainPageSize,
                        totalObsRows
                      ).toLocaleString()} of ${totalObsRows.toLocaleString()})`
                    : 'Raw Haptic vs. Gauge Est. • newest first'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <span>Rows</span>
                <select
                  value={rainPageSize}
                  onChange={(e) => setRainPageSize(Number(e.target.value))}
                  aria-label="Rain comparison rows per page"
                  className="rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] px-2 py-1 text-xs font-mono-tabular text-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>

              <button
                type="button"
                onClick={handleExportRainCsv}
                disabled={totalObsRows === 0 || isLoading}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950 hover:opacity-90 disabled:opacity-45 transition-opacity whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Export Rain CSV
              </button>
            </div>
          </div>

          {isLoading && paginatedRainRows.length === 0 ? (
            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Loading historical rain comparison for {rangeDisplayLabel}…
            </div>
          ) : paginatedRainRows.length === 0 ? (
            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {isConfigured
                ? 'No rain observations available in the selected timeframe.'
                : 'Connect your Tempest station in Settings to populate historical rain comparisons.'}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-[#E6ECF5] dark:border-[#1E293B]">
                <div className="max-h-[460px] overflow-y-auto">
                  <table className="w-full border-collapse text-left">
                    <thead className="sticky top-0 z-10 bg-[#F4F6FA] dark:bg-[#0B0F17] border-b border-[#E6ECF5] dark:border-[#1E293B]">
                      <tr className="text-[10px] sm:text-[10.5px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="px-2 sm:px-3 py-2.5 font-semibold whitespace-nowrap">
                          Timestamp
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          Raw Rain
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          Cal. Est.
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          Diff
                        </th>
                        <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                          Pressure
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6ECF5] dark:divide-[#1E293B] bg-white dark:bg-[#111827] text-xs sm:text-sm font-mono-tabular">
                      {paginatedRainRows.map((row) => {
                        const hasRain = row.rawRainIn > 0.0001 || row.calibratedRainIn > 0.0001;
                        const hasPositiveDiff = row.diffIn > 0.0001;
                        const hasNegativeDiff = row.diffIn < -0.0001;
                        return (
                          <tr
                            key={row.timestampMs}
                            className="hover:bg-[#F8FAFC] dark:hover:bg-[#0B0F17]/50 transition-colors"
                          >
                            <td className="px-2 sm:px-3 py-2 text-slate-800 dark:text-slate-100 whitespace-nowrap">
                              <span className="text-slate-400 dark:text-slate-500 mr-1">
                                {formatTableDate(row.timestampMs)}
                              </span>
                              <span className="sm:hidden">
                                {formatCompactTimeHM(row.timestampMs)}
                              </span>
                              <span className="hidden sm:inline">
                                {formatTimeHMS(row.timestampMs, stationConnection.timezoneId)}
                              </span>
                            </td>
                            <td
                              className={`px-2 sm:px-3 py-2 text-right whitespace-nowrap ${
                                hasRain
                                  ? 'text-sky-600 dark:text-sky-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {formatRainInches(row.rawRainIn)}
                            </td>
                            <td
                              className={`px-2 sm:px-3 py-2 text-right whitespace-nowrap ${
                                hasRain
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {formatRainInches(row.calibratedRainIn)}
                            </td>
                            <td
                              className={`px-2 sm:px-3 py-2 text-right whitespace-nowrap ${
                                hasPositiveDiff
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : hasNegativeDiff
                                  ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {formatRainDiff(row.diffIn)}
                            </td>
                            <td className="px-2 sm:px-3 py-2 text-right text-slate-700 dark:text-slate-200 whitespace-nowrap">
                              {row.seaLevelPressureInHg != null
                                ? `${row.seaLevelPressureInHg.toFixed(2)} inHg`
                                : '--'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Rain Table Pagination Footer */}
              {rainTotalPages > 1 && (
                <TablePaginationFooter
                  currentPage={safeRainPage}
                  totalPages={rainTotalPages}
                  onSelectPage={setRainPage}
                />
              )}
            </>
          )}
        </div>
      </div>

      {/* Toggle-Revealed Alert-Level Gusts Card (Hidden When Gust Log Toggle Is Off) */}
      {showGustLog && (
        <div className="w-full rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 space-y-3.5">
          {/* Header Row: Title & Count + Copy NWS & Export Gust CSV */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-4 h-4 text-rose-500" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Alert-Level Gusts ({alertLevelGusts.length}{' '}
                  {alertLevelGusts.length === 1 ? 'Event' : 'Events'})
                </h3>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  Un-downsampled obs_st &amp; rapid_wind peaks in {rangeDisplayLabel} • newest first
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyNwsGustLog}
                disabled={alertLevelGusts.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-800 dark:text-slate-100 hover:border-sky-500 disabled:opacity-45 transition-colors whitespace-nowrap cursor-pointer"
              >
                {nwsCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    Copied NWS
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    Copy NWS
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleExportAlertGustCsv}
                disabled={alertLevelGusts.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950 hover:opacity-90 disabled:opacity-45 transition-opacity whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                Export Gust CSV
              </button>
            </div>
          </div>

          {/* Interactive Filter Controls: Threshold Source Toggle + Interval Grouping Pill */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            {/* Threshold Source Toggle: Raw >= [X] mph | 10m >= [X] mph */}
            <div
              className="inline-flex p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]"
              role="group"
              aria-label="Gust threshold source"
            >
              <button
                type="button"
                onClick={() => setGustThresholdSource('raw')}
                className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-mono font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  gustThresholdSource === 'raw'
                    ? 'bg-slate-900 text-white dark:bg-amber-400 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Raw &gt;= {formatWindValue(gustThresholdMph, windUnit, 0)} {uLabel}
              </button>
              <button
                type="button"
                onClick={() => setGustThresholdSource('10m')}
                className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-mono font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  gustThresholdSource === '10m'
                    ? 'bg-slate-900 text-white dark:bg-purple-400 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                10m &gt;= {formatWindValue(gustThresholdMph, windUnit, 0)} {uLabel}
              </button>
            </div>

            {/* Interval Grouping Pill: All 1-Min | 5m | 15m */}
            <div
              className="inline-flex p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]"
              role="group"
              aria-label="Gust interval grouping"
            >
              {(
                [
                  { id: '1m', label: 'All 1-Min' },
                  { id: '5m', label: '5m' },
                  { id: '15m', label: '15m' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setGustGroupInterval(opt.id)}
                  className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-mono font-bold transition-colors whitespace-nowrap cursor-pointer ${
                    gustGroupInterval === opt.id
                      ? 'bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Side-by-Side Raw & 10m Responsive Table */}
          {alertLevelGusts.length === 0 ? (
            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-4 py-7 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <p>
                No gusts met{' '}
                <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                  {gustThresholdSource === 'raw' ? 'Raw' : '10m'} &gt;={' '}
                  {formatWindValue(gustThresholdMph, windUnit, 0)} {uLabel}
                </span>{' '}
                in {rangeDisplayLabel}.
              </p>
              {totalObsRows > 0 && (
                <p className="text-[11px] font-mono-tabular text-slate-400 dark:text-slate-500">
                  Window peaks: Raw {formatWindValue(rawSummary.peakGustMph, windUnit)} {uLabel} ·
                  10m Open {formatWindValue(openSummary.estPeakGustMph, windUnit)} {uLabel}
                  {gustThresholdSource === 'raw' && openSummary.estPeakGustMph >= gustThresholdMph
                    ? ` — switch to 10m >= ${formatWindValue(gustThresholdMph, windUnit, 0)} ${uLabel} to inspect open-terrain peaks.`
                    : ''}
                </p>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[#E6ECF5] dark:border-[#1E293B]">
              <div className="max-h-[460px] overflow-y-auto">
                <table className="w-full border-collapse text-left">
                  <thead className="sticky top-0 z-10 bg-[#F4F6FA] dark:bg-[#0B0F17] border-b border-[#E6ECF5] dark:border-[#1E293B]">
                    <tr className="text-[10px] sm:text-[10.5px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="px-2 sm:px-3 py-2.5 font-semibold whitespace-nowrap">
                        Exact Timestamp
                      </th>
                      <th className="px-2 sm:px-3 py-2.5 font-semibold whitespace-nowrap">
                        Direction
                      </th>
                      <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                        Raw Avg
                      </th>
                      <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                        Raw Gust
                      </th>
                      <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                        10m Open Avg
                      </th>
                      <th className="px-2 sm:px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                        10m Open Gust
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6ECF5] dark:divide-[#1E293B] bg-white dark:bg-[#111827] text-xs sm:text-sm font-mono-tabular">
                    {alertLevelGusts.map((row) => {
                      const rawExceeded = row.rawGustMph >= gustThresholdMph;
                      const openExceeded = row.openGustMph >= gustThresholdMph;
                      return (
                        <tr
                          key={row.id}
                          className="hover:bg-[#F8FAFC] dark:hover:bg-[#0B0F17]/50 transition-colors"
                        >
                          <td className="px-2 sm:px-3 py-2 text-slate-800 dark:text-slate-100 whitespace-nowrap">
                            <span>
                              {formatTableDate(row.timestampMs)},{' '}
                              {formatTimeHMS(row.timestampMs, stationConnection.timezoneId)}
                            </span>
                            {row.source === 'rapid_wind' && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-sky-500/12 text-sky-600 dark:text-sky-400 border border-sky-500/25">
                                3s
                              </span>
                            )}
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            <span className="font-semibold">
                              {degreesToCardinal(row.directionDeg)}
                            </span>{' '}
                            <span className="text-slate-400 dark:text-slate-500">
                              {Math.round(row.directionDeg)}°
                            </span>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {formatWindValue(row.rawAvgMph, windUnit)}
                            <span className="text-[10px] text-slate-400 ml-0.5">{uLabel}</span>
                          </td>
                          <td
                            className={`px-2 sm:px-3 py-2 text-right font-bold whitespace-nowrap ${
                              rawExceeded
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {formatWindValue(row.rawGustMph, windUnit)}
                            <span className="text-[10px] opacity-80 ml-0.5">{uLabel}</span>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-sky-600 dark:text-sky-400 font-semibold whitespace-nowrap">
                            {formatWindValue(row.openAvgMph, windUnit)}
                            <span className="text-[10px] opacity-80 ml-0.5">{uLabel}</span>
                          </td>
                          <td
                            className={`px-2 sm:px-3 py-2 text-right font-bold whitespace-nowrap ${
                              openExceeded
                                ? 'text-purple-600 dark:text-purple-400'
                                : 'text-amber-700 dark:text-amber-300'
                            }`}
                          >
                            {formatWindValue(row.openGustMph, windUnit)}
                            <span className="text-[10px] opacity-80 ml-0.5">{uLabel}</span>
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
  );
};

const TablePaginationFooter: React.FC<{
  currentPage: number;
  totalPages: number;
  onSelectPage: (page: number) => void;
}> = ({ currentPage, totalPages, onSelectPage }) => (
  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
    <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
      Page {currentPage} of {totalPages}
    </span>
    <div className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => onSelectPage(1)}
        disabled={currentPage <= 1}
        className="px-2 py-1 rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-40 cursor-pointer"
      >
        First
      </button>
      <button
        type="button"
        onClick={() => onSelectPage(Math.max(1, currentPage - 1))}
        disabled={currentPage <= 1}
        aria-label="Previous page"
        className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-40 cursor-pointer"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
        Prev
      </button>
      <button
        type="button"
        onClick={() => onSelectPage(Math.min(totalPages, currentPage + 1))}
        disabled={currentPage >= totalPages}
        aria-label="Next page"
        className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-40 cursor-pointer"
      >
        Next
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onSelectPage(totalPages)}
        disabled={currentPage >= totalPages}
        className="px-2 py-1 rounded-lg bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 disabled:opacity-40 cursor-pointer"
      >
        Last
      </button>
    </div>
  </div>
);

const KpiCard: React.FC<{
  label: string;
  value: string;
  sub: string;
  accent?: string;
}> = ({ label, value, sub, accent }) => (
  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4">
    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</div>
    <div
      className={`text-xl font-mono-tabular font-bold mt-1 ${
        accent ?? 'text-slate-900 dark:text-slate-100'
      }`}
    >
      {value}
    </div>
    <div className="text-[11px] sm:text-xs leading-snug text-slate-500 dark:text-slate-400 mt-0.5 break-words">
      {sub}
    </div>
  </div>
);
