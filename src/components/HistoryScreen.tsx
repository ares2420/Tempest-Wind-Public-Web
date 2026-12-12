import React, { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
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
} from '../engine/calibration';
import { formatWindValue, windUnitLabel } from '../engine/units';
import { CompassScalePillToggle, UnitPillToggle } from './SegmentedControls';
import {
  PressureDewPointChart,
  RainAccumulationChart,
  WindHistoryChart,
} from './TelemetryCharts';
import { WindRoseCard } from './WindRoseCard';

interface HistoryScreenProps {
  preferences: TempestPreferences;
  activeRange: HistoryRange;
  chartPoints: HistoryPoint[];
  rawPoints: HistoryPoint[];
  isLoading: boolean;
  error: string | null;
  onSelectRange: (range: HistoryRange) => void;
  onRefresh: () => void;
  onSelectUnit: (unit: WindUnit) => void;
  onOpenSettings: () => void;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  preferences,
  activeRange,
  chartPoints,
  rawPoints,
  isLoading,
  error,
  onSelectRange,
  onRefresh,
  onSelectUnit,
  onOpenSettings,
}) => {
  const [show10m, setShow10m] = useState(preferences.isCompass10mMode);
  const { windUnit, openTerrainTrim, rainCalibrationTrim, gustThresholdMph, siteCalibration } =
    preferences;
  const isConfigured = Boolean(
    preferences.personalAccessToken.trim() && preferences.stationConnection.deviceId
  );

  const displayedChartPoints = useMemo(() => {
    if (!show10m) return chartPoints;
    return adjustHistoryPointsForOpenTerrain(chartPoints, openTerrainTrim, siteCalibration, true);
  }, [chartPoints, show10m, openTerrainTrim, siteCalibration]);

  const displayedRawPoints = useMemo(() => {
    if (!show10m) return rawPoints;
    return adjustHistoryPointsForOpenTerrain(rawPoints, openTerrainTrim, siteCalibration, true);
  }, [rawPoints, show10m, openTerrainTrim, siteCalibration]);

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
            {[HistoryRange.HOURS_24, HistoryRange.DAYS_7, HistoryRange.DAYS_30].map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => onSelectRange(r)}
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
        </div>
      </div>

      {!isConfigured && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-amber-950 dark:text-amber-100">
            Configure your WeatherFlow Personal Access Token in Settings to query 24h, 7d, and 30d device history.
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
              : '—'
          }
          sub={
            rawPoints.length > 0 && show10m
              ? `${openSummary.peakGustDeltaVsRawMph >= 0 ? '+' : ''}${formatWindValue(openSummary.peakGustDeltaVsRawMph, windUnit)} ${uLabel} vs raw`
              : `${activeRange} window`
          }
          accent="text-amber-600 dark:text-amber-400"
        />
        <KpiCard
          label={`Mean Wind (${show10m ? '10m Est' : 'Raw'})`}
          value={
            rawPoints.length > 0
              ? `${formatWindValue(show10m ? openSummary.estAvgWindMph : rawSummary.avgMph, windUnit)} ${uLabel}`
              : '—'
          }
          sub={rawPoints.length > 0 ? `${rawPoints.length} obs buckets` : 'No data yet'}
          accent="text-sky-600 dark:text-sky-400"
        />
        <KpiCard
          label="Raw Haptic Rain"
          value={rawPoints.length > 0 ? `${rawSummary.rawRainIn.toFixed(2)} in` : '—'}
          sub="Direct obs_st[12] register"
        />
        <KpiCard
          label="Calibrated Rain"
          value={rawPoints.length > 0 ? `${rawSummary.calRainIn.toFixed(2)} in` : '—'}
          sub={`Gauge trim ×${rainCalibrationTrim.toFixed(2)}`}
          accent="text-emerald-600 dark:text-emerald-400"
        />
      </div>

      {/* Main Wind Trend Chart */}
      <WindHistoryChart
        points={displayedChartPoints}
        unit={windUnit}
        thresholdMph={gustThresholdMph}
        title={`Wind Speed, Gusts & Lulls (${activeRange} · ${show10m ? '10m Open Terrain Est' : 'Raw Sensor'})`}
      />

      {/* Pressure & Dew Point + Rain Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <PressureDewPointChart points={displayedChartPoints} />
        <RainAccumulationChart
          points={displayedChartPoints}
          rainCalibrationTrim={rainCalibrationTrim}
        />
      </div>

      {/* Historical Wind Rose */}
      <WindRoseCard
        points={displayedRawPoints}
        unit={windUnit}
        title={`Historical Wind Rose (${activeRange})`}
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
    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{sub}</div>
  </div>
);
