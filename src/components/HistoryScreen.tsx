import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Download, RefreshCw } from 'lucide-react';
import {
  HistoryPoint,
  HistoryRange,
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
  const [startInput, setStartInput] = useState<string>(() =>
    toLocalDateTimeInputValue(customStartMs)
  );
  const [endInput, setEndInput] = useState<string>(() => toLocalDateTimeInputValue(customEndMs));
  const [rangeValidationError, setRangeValidationError] = useState<string | null>(null);

  useEffect(() => {
    setStartInput(toLocalDateTimeInputValue(customStartMs));
    setEndInput(toLocalDateTimeInputValue(customEndMs));
  }, [customStartMs, customEndMs]);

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

    const stationSlug = slugifyStationName(stationConnection.stationName);
    const dateTag =
      activeRange === HistoryRange.CUSTOM
        ? `${formatDateSlug(customStartMs)}-to-${formatDateSlug(customEndMs)}`
        : `${activeRange}-${formatDateSlug(Date.now())}`;
    const filename = `${stationSlug}-history-${dateTag}.csv`;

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
    </div>
  );
};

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
