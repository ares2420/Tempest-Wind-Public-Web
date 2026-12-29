import React, { useState } from 'react';
import { BarChart3, Droplets, RotateCcw, SlidersHorizontal, Wind } from 'lucide-react';
import {
  DistributionBin,
  LiveWindTick,
  Rolling1hPeakGustSummary,
  SiteCalibrationConfig,
  WindSample,
  WindUnit,
} from '../engine/types';
import {
  calibrateRainRate,
  estimateOpenTerrainWind,
  MAX_RAIN_GAUGE_MULTIPLIER,
  MIN_RAIN_GAUGE_MULTIPLIER,
} from '../engine/calibration';
import {
  convertWindFromMph,
  formatNwsPeakStamp,
  formatWindValue,
  windUnitLabel,
} from '../engine/units';

const WIND_TIER_GRADIENTS: ReadonlyArray<{
  idSuffix: string;
  bottomColor: string;
  topColor: string;
}> = [
  { idSuffix: 'blue', bottomColor: '#0369A1', topColor: '#7DD3FC' }, // 0 – 7.9 mph (Light)
  { idSuffix: 'green', bottomColor: '#15803D', topColor: '#86EFAC' }, // 8.0 – 14.9 mph (Moderate)
  { idSuffix: 'yellow', bottomColor: '#A16207', topColor: '#FEF08A' }, // 15.0 – 24.9 mph (Fresh / Alert Zone)
  { idSuffix: 'orange', bottomColor: '#C2410C', topColor: '#FDBA74' }, // 25.0 – 38.9 mph (Strong / Near-Gale)
  { idSuffix: 'red', bottomColor: '#991B1B', topColor: '#FCA5A5' }, // 39.0+ mph (Gale / Extreme)
];

const GUST_REFERENCE_MARKS = [5, 15, 30] as const;

function resolveWindTierIndex(gustMph: number, alertThresholdMph: number): 0 | 1 | 2 | 3 | 4 {
  let tier: 0 | 1 | 2 | 3 | 4;
  if (gustMph >= 39.0) {
    tier = 4;
  } else if (gustMph >= 25.0) {
    tier = 3;
  } else if (gustMph >= 15.0) {
    tier = 2;
  } else if (gustMph >= 8.0) {
    tier = 1;
  } else {
    tier = 0;
  }

  // Alert Threshold Color Sync for custom thresholds below 15 mph
  if (alertThresholdMph < 15.0) {
    if (gustMph >= alertThresholdMph + 10.0 && tier < 3) {
      tier = 3;
    } else if (gustMph >= alertThresholdMph && tier < 2) {
      tier = 2;
    }
  }

  return tier;
}

export const RecentGustHistoryBar: React.FC<{
  samples: WindSample[];
  thresholdMph: number;
  unit: WindUnit;
}> = ({ samples, thresholdMph, unit }) => {
  const gradPrefix = React.useId().replace(/:/g, '');
  const recent = samples.slice(-24);
  const uLabel = windUnitLabel(unit);

  // Dynamic Y-axis ceiling from highest captured gust in visible buffer (active Raw|10m & mph|kt),
  // rounded up to the next clean 10 mph/kt step (10, 20, 30, 40, ...).
  const maxCapturedDisplay = recent.reduce((peak, s) => {
    const valDisplay = convertWindFromMph(Math.max(s.gustMph, s.sustainedMph), unit);
    return valDisplay > peak ? valDisplay : peak;
  }, 0);
  const maxScale = Math.max(10, Math.ceil(maxCapturedDisplay / 10) * 10);
  const centerValue = maxScale / 2;

  const alertDisplay = convertWindFromMph(thresholdMph, unit);
  const showAlertLine = alertDisplay > 0 && alertDisplay <= maxScale;
  const matchesAlertHeight = (val: number) =>
    showAlertLine && Math.abs(val - alertDisplay) < 0.75;

  const alertMatchesCenter = matchesAlertHeight(centerValue);

  // Subtle 5 / 15 / 30 reference marks strictly inside 0 < value < maxScale,
  // omitting any mark where the red alert threshold line lands.
  const activeRefMarks = GUST_REFERENCE_MARKS.filter(
    (mark) => mark > 0 && mark < maxScale && !matchesAlertHeight(mark)
  );
  // Skip duplicate right-edge label when a reference mark already matches the center midpoint
  const rightRefLabels = activeRefMarks.filter((mark) => mark !== centerValue);

  const SVG_HEIGHT = 64;
  const PLOT_TOP = 6;
  const PLOT_BOTTOM = 58;
  const INNER_HEIGHT = PLOT_BOTTOM - PLOT_TOP;

  const valueToY = (valDisplay: number): number => {
    const clamped = Math.max(0, Math.min(maxScale, valDisplay));
    return PLOT_BOTTOM - (clamped / maxScale) * INNER_HEIGHT;
  };

  const showSubtleCenterLine =
    !alertMatchesCenter && !activeRefMarks.includes(centerValue as 5 | 15 | 30);

  return (
    <div className="w-full rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-3.5 py-3">
      <div className="flex items-center justify-between text-[11px] mb-2">
        <span className="font-medium text-slate-600 dark:text-slate-400">
          Gust Intensity &amp; Recent Peaks
        </span>
        <span className="font-mono-tabular font-semibold text-rose-600 dark:text-rose-400">
          Alert {formatWindValue(thresholdMph, unit, 0)} {uLabel}
        </span>
      </div>

      {recent.length === 0 ? (
        <div className="w-full h-16 flex items-center justify-center text-[11px] text-slate-400 dark:text-slate-600 font-mono">
          Awaiting rapid wind samples...
        </div>
      ) : (
        <div className="flex items-stretch h-16 w-full select-none">
          {/* Left Y-Axis Labels with semi-transparent dark backdrop so dashed lines never cut through numbers */}
          <div
            className="relative w-[48px] shrink-0 h-16 z-10 pr-1.5 pointer-events-none"
            aria-hidden="true"
          >
            <span className="absolute top-0 right-1.5 bg-slate-950/75 px-1 rounded text-[10px] leading-[12px] font-mono-tabular text-slate-100/90 whitespace-nowrap">
              {maxScale} {uLabel}
            </span>
            {!alertMatchesCenter && (
              <span className="absolute top-1/2 -translate-y-1/2 right-1.5 bg-slate-950/75 px-1 rounded text-[10px] leading-[12px] font-mono-tabular text-slate-200/85 whitespace-nowrap">
                {centerValue}
              </span>
            )}
            <span className="absolute bottom-0 right-1.5 bg-slate-950/75 px-1 rounded text-[10px] leading-[12px] font-mono-tabular text-slate-100/90 whitespace-nowrap">
              0 {uLabel}
            </span>
          </div>

          {/* Main Bar Graph & Reference Lines */}
          <svg
            width="100%"
            height={SVG_HEIGHT}
            className="flex-1 min-w-0 block h-16 overflow-visible"
            role="img"
            aria-label={`Gust intensity and recent peaks chart scaled 0 to ${maxScale} ${uLabel}`}
          >
            <defs>
              {WIND_TIER_GRADIENTS.map((tier) => (
                <linearGradient
                  key={tier.idSuffix}
                  id={`${gradPrefix}-${tier.idSuffix}`}
                  x1="0"
                  y1="1"
                  x2="0"
                  y2="0"
                >
                  <stop offset="0%" stopColor={tier.bottomColor} />
                  <stop offset="100%" stopColor={tier.topColor} />
                </linearGradient>
              ))}
            </defs>

            {/* Subtle 0 baseline */}
            <line
              x1="0%"
              x2="100%"
              y1={PLOT_BOTTOM}
              y2={PLOT_BOTTOM}
              stroke="currentColor"
              strokeWidth="1"
              className="text-slate-300/70 dark:text-slate-700/70"
            />

            {/* Optional subtle midpoint hairline when midpoint isn't already a 5/15/30 mark or alert */}
            {showSubtleCenterLine && (
              <line
                x1="0%"
                x2="100%"
                y1={valueToY(centerValue)}
                y2={valueToY(centerValue)}
                stroke="currentColor"
                strokeWidth="1"
                strokeDasharray="2 4"
                className="text-slate-400/30 dark:text-slate-500/25"
              />
            )}

            {/* Subtle 5 / 15 / 30 gray dashed horizontal reference lines */}
            {activeRefMarks.map((mark) => {
              const y = valueToY(mark);
              return (
                <line
                  key={`ref-line-${mark}`}
                  x1="0%"
                  x2="100%"
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  className="text-slate-400/45 dark:text-slate-500/40"
                />
              );
            })}

            {/* 5-Tier Smooth Vertical Gradient Bars */}
            {recent.map((s, idx) => {
              const barGustMph = Math.max(s.gustMph, s.sustainedMph);
              const barDisplay = convertWindFromMph(barGustMph, unit);
              const tierIndex = resolveWindTierIndex(barGustMph, thresholdMph);
              const tierGrad = WIND_TIER_GRADIENTS[tierIndex];

              const slotPct = 100 / recent.length;
              const gapPct = Math.min(1.0, slotPct * 0.22);
              const widthPct = Math.max(0.8, slotPct - gapPct);
              const xPct = idx * slotPct + gapPct / 2;

              const barHeight =
                barDisplay > 0
                  ? Math.max(3, (Math.min(barDisplay, maxScale) / maxScale) * INNER_HEIGHT)
                  : 1.5;
              const barY = PLOT_BOTTOM - barHeight;

              return (
                <g key={`${s.timestampMs}_${idx}`}>
                  <title>
                    {`Gust ${formatWindValue(barGustMph, unit)} / Avg ${formatWindValue(
                      s.sustainedMph,
                      unit
                    )} ${uLabel}`}
                  </title>
                  <rect
                    x={`${xPct}%`}
                    y={barY}
                    width={`${widthPct}%`}
                    height={barHeight}
                    rx="2"
                    ry="2"
                    fill={`url(#${gradPrefix}-${tierGrad.idSuffix})`}
                  />
                </g>
              );
            })}

            {/* Crisp Unlabeled Red Dashed Alert Threshold Line (when alertThreshold <= maxScale) */}
            {showAlertLine && (
              <line
                x1="0%"
                x2="100%"
                y1={valueToY(alertDisplay)}
                y2={valueToY(alertDisplay)}
                stroke="#EF4444"
                strokeWidth="1.5"
                strokeDasharray="4 3"
                className="pointer-events-none"
              />
            )}
          </svg>

          {/* Right-Edge Subtle 5 / 15 / 30 Reference Labels (non-overlapping, skips center & alert) */}
          {rightRefLabels.length > 0 && (
            <svg
              width="20"
              height={SVG_HEIGHT}
              className="shrink-0 overflow-visible"
              aria-hidden="true"
            >
              {rightRefLabels.map((mark) => (
                <text
                  key={`ref-label-${mark}`}
                  x="4"
                  y={valueToY(mark)}
                  textAnchor="start"
                  dominantBaseline="central"
                  className="fill-slate-500/65 dark:fill-slate-400/60 text-[10px] font-mono-tabular"
                >
                  {mark}
                </text>
              ))}
            </svg>
          )}
        </div>
      )}
    </div>
  );
};

export const OpenTerrainWindCard: React.FC<{
  liveTick: LiveWindTick;
  rolling1hPeak?: Rolling1hPeakGustSummary;
  unit: WindUnit;
  openTerrainTrim: number;
  thresholdMph: number;
  alertsEnabled: boolean;
  siteCalibration: SiteCalibrationConfig;
  isLiveData: boolean;
  timezoneId?: string;
  onTrimChanged: (trim: number) => void;
}> = ({
  liveTick,
  rolling1hPeak,
  unit,
  openTerrainTrim,
  thresholdMph,
  alertsEnabled,
  siteCalibration,
  isLiveData,
  timezoneId,
  onTrimChanged,
}) => {
  const est = estimateOpenTerrainWind(
    liveTick.avg1mMph,
    liveTick.gustMph,
    liveTick.directionDeg,
    openTerrainTrim,
    siteCalibration,
    true
  );

  // Tile 1: Real-time 3-second rapid_wind speed scaled by active sector effective 10m multiplier
  // (falls back to 1-minute obs_st average only if rapid_wind has not arrived yet)
  const rawLiveSpeedMph = Math.max(
    0,
    liveTick.lastUpdatedMs > 0 ? liveTick.speedMph : liveTick.avg1mMph
  );
  const live10mSpeedMph = rawLiveSpeedMph * est.effectiveMultiplier;
  const live10mDeltaMph = live10mSpeedMph - rawLiveSpeedMph;

  const hasRolling1hPeak = Boolean(rolling1hPeak && rolling1hPeak.sampleCount > 0 && rolling1hPeak.est10mPeakTimestampMs != null);
  const displayPeak10mMph = hasRolling1hPeak
    ? rolling1hPeak!.est10mPeakGustMph
    : est.estPeakGustMph;
  const displayPeak10mDeltaMph = hasRolling1hPeak
    ? rolling1hPeak!.est10mPeakGustMph - rolling1hPeak!.rawGustForEstPeakMph
    : est.gustDeltaMph;
  const peakStampDirDeg = hasRolling1hPeak
    ? rolling1hPeak!.est10mPeakDirectionDeg
    : liveTick.peakGustDirectionDeg ?? liveTick.directionDeg;
  const peakStampTsMs = hasRolling1hPeak
    ? rolling1hPeak!.est10mPeakTimestampMs!
    : liveTick.peakGustTimestampMs ?? liveTick.lastUpdatedMs;

  const estGustExceeded = alertsEnabled && isLiveData && displayPeak10mMph >= thresholdMph;
  const uLabel = windUnitLabel(unit);

  return (
    <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Wind className="w-4 h-4 text-sky-500 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
              10m Open-Terrain Wind Estimate
            </h3>
            <p className="text-[11px] sm:text-xs leading-snug text-slate-500 dark:text-slate-400 mt-0.5 break-words">
              {est.sectorLabel} · ×{est.effectiveMultiplier.toFixed(2)} transfer factor
            </p>
          </div>
        </div>
        <span className="font-mono-tabular text-xs text-sky-600 dark:text-sky-400 font-semibold whitespace-nowrap">
          Base ×{est.baseMultiplier.toFixed(2)}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
        {/* Tile 1: Live 10m Speed (3s rapid_wind stream) */}
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
              {isLiveData && (
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              )}
              <span
                className={`relative inline-flex rounded-full h-2 w-2 ${
                  isLiveData ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
                }`}
              />
            </span>
            <span className="truncate">Live 10m Speed</span>
          </div>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
              {isLiveData ? formatWindValue(live10mSpeedMph, unit) : '--'}
            </span>
            <span className="text-xs font-mono text-slate-500">{uLabel}</span>
          </div>
          <div className="text-[11px] font-mono-tabular text-emerald-600 dark:text-emerald-400 mt-0.5">
            {isLiveData
              ? `${live10mDeltaMph >= 0 ? '+' : ''}${convertWindFromMph(live10mDeltaMph, unit).toFixed(1)} ${uLabel} vs. raw`
              : '3s rapid_wind stream'}
          </div>
        </div>

        {/* Tile 2: Est. 10m Sustained (1m obs_st avg) */}
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Est. 10m Sustained (1m)
          </div>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
              {isLiveData ? formatWindValue(est.estSustainedMph, unit) : '--'}
            </span>
            <span className="text-xs font-mono text-slate-500">{uLabel}</span>
          </div>
          <div className="text-[11px] font-mono-tabular text-sky-600 dark:text-sky-400 mt-0.5">
            {isLiveData
              ? `${est.sustainedDeltaMph >= 0 ? '+' : ''}${convertWindFromMph(est.sustainedDeltaMph, unit).toFixed(1)} ${uLabel} vs. raw`
              : 'WMO log-law model'}
          </div>
        </div>

        {/* Tile 3: Est. 10m Peak Gust (1h) */}
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Est. 10m Peak Gust (1h)
          </div>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span
              className={`text-2xl font-mono-tabular font-bold ${
                estGustExceeded
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {isLiveData ? formatWindValue(displayPeak10mMph, unit) : '--'}
            </span>
            <span className="text-xs font-mono text-slate-500">{uLabel}</span>
          </div>
          <div className="text-[11px] font-mono-tabular text-amber-600 dark:text-amber-400 mt-0.5">
            {isLiveData
              ? `${displayPeak10mDeltaMph >= 0 ? '+' : ''}${convertWindFromMph(displayPeak10mDeltaMph, unit).toFixed(1)} ${uLabel} vs. raw`
              : '0.60× turbulence-damped'}
          </div>
          {isLiveData && peakStampTsMs > 0 && (
            <div className="text-[10.5px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
              {formatNwsPeakStamp(peakStampDirDeg, peakStampTsMs, timezoneId)}
            </div>
          )}
        </div>
      </div>

      {/* Trim Calibration Slider */}
      <div className="mt-4 pt-3.5 border-t border-[#E6ECF5] dark:border-[#1E293B]">
        <div className="flex items-center justify-between text-xs mb-2">
          <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
            Open-Terrain Trim
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
              {openTerrainTrim.toFixed(2)}×
            </span>
            {Math.abs(openTerrainTrim - 1.0) > 0.005 && (
              <button
                type="button"
                onClick={() => onTrimChanged(1.0)}
                className="inline-flex items-center gap-1 text-[11px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            )}
          </div>
        </div>
        <input
          type="range"
          min={0.8}
          max={1.3}
          step={0.01}
          value={openTerrainTrim}
          onChange={(e) => onTrimChanged(Number(e.target.value))}
          className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
          aria-label="Open terrain calibration trim multiplier"
        />
        <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
          <span>0.80×</span>
          <span>1.00× Neutral</span>
          <span>1.30×</span>
        </div>
      </div>
    </div>
  );
};

export const GustAnalyticsCard: React.FC<{
  gustDistribution24h: DistributionBin[];
  windDistribution24h: DistributionBin[];
  peak24hGustMph: number;
  peak24hGustDirectionDeg?: number;
  peak24hGustTimestampMs?: number | null;
  peak24hWindMph: number;
  adjustedGustDistribution24h: DistributionBin[];
  adjustedWindDistribution24h: DistributionBin[];
  adjustedPeak24hGustMph: number;
  adjustedPeak24hGustDirectionDeg?: number;
  adjustedPeak24hGustTimestampMs?: number | null;
  adjustedPeak24hWindMph: number;
  sampleCount24h: number;
  unit: WindUnit;
  thresholdMph: number;
  timezoneId?: string;
}> = ({
  gustDistribution24h,
  windDistribution24h,
  peak24hGustMph,
  peak24hGustDirectionDeg = 0,
  peak24hGustTimestampMs = null,
  peak24hWindMph,
  adjustedGustDistribution24h,
  adjustedWindDistribution24h,
  adjustedPeak24hGustMph,
  adjustedPeak24hGustDirectionDeg = 0,
  adjustedPeak24hGustTimestampMs = null,
  adjustedPeak24hWindMph,
  sampleCount24h,
  unit,
  thresholdMph,
  timezoneId,
}) => {
  const [show10m, setShow10m] = useState(false);
  const [metric, setMetric] = useState<'gust' | 'wind'>('gust');

  const bins = show10m
    ? metric === 'gust'
      ? adjustedGustDistribution24h
      : adjustedWindDistribution24h
    : metric === 'gust'
    ? gustDistribution24h
    : windDistribution24h;

  const peakGust = show10m ? adjustedPeak24hGustMph : peak24hGustMph;
  const peakGustDirDeg = show10m ? adjustedPeak24hGustDirectionDeg : peak24hGustDirectionDeg;
  const peakGustTsMs = show10m ? adjustedPeak24hGustTimestampMs : peak24hGustTimestampMs;
  const peakWind = show10m ? adjustedPeak24hWindMph : peak24hWindMph;
  const maxPct = Math.max(20, ...bins.map((b) => b.pct));
  const uLabel = windUnitLabel(unit);

  return (
    <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-amber-500" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              24h Gust &amp; Wind Distribution
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {sampleCount24h > 0 ? `${sampleCount24h} observations sampled` : 'Awaiting 24h observation window'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex p-0.5 rounded-lg bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]">
            <button
              type="button"
              onClick={() => setMetric('gust')}
              className={`px-2 py-1 text-[11px] font-medium rounded-md cursor-pointer transition-colors ${
                metric === 'gust'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Gusts
            </button>
            <button
              type="button"
              onClick={() => setMetric('wind')}
              className={`px-2 py-1 text-[11px] font-medium rounded-md cursor-pointer transition-colors ${
                metric === 'wind'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Sustained
            </button>
          </div>

          <div className="inline-flex p-0.5 rounded-lg bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]">
            <button
              type="button"
              onClick={() => setShow10m(false)}
              className={`px-2 py-1 text-[11px] font-mono font-semibold rounded-md cursor-pointer transition-colors ${
                !show10m
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              Raw
            </button>
            <button
              type="button"
              onClick={() => setShow10m(true)}
              className={`px-2 py-1 text-[11px] font-mono font-semibold rounded-md cursor-pointer transition-colors ${
                show10m
                  ? 'bg-sky-500 text-slate-950 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              10m
            </button>
          </div>
        </div>
      </div>

      {/* Peak 24h KPI strip */}
      <div className="grid grid-cols-2 gap-3 mt-4">
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] px-3 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            24h Peak Gust {show10m ? '(10m Est)' : '(Raw)'}
          </div>
          <div className="text-lg font-mono-tabular font-bold text-amber-600 dark:text-amber-400 mt-0.5">
            {sampleCount24h > 0 ? `${formatWindValue(peakGust, unit)} ${uLabel}` : '--'}
          </div>
          {sampleCount24h > 0 && peakGustTsMs != null && (
            <div className="text-[10.5px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
              {formatNwsPeakStamp(peakGustDirDeg, peakGustTsMs, timezoneId)}
            </div>
          )}
        </div>
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] px-3 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            24h Peak Sustained {show10m ? '(10m Est)' : '(Raw)'}
          </div>
          <div className="text-lg font-mono-tabular font-bold text-sky-600 dark:text-sky-400 mt-0.5">
            {sampleCount24h > 0 ? `${formatWindValue(peakWind, unit)} ${uLabel}` : '--'}
          </div>
        </div>
      </div>

      {/* Histogram Bars */}
      <div className="mt-4 space-y-2">
        {bins.map((bin) => {
          const widthPct = sampleCount24h > 0 ? Math.max(bin.count > 0 ? 3 : 0, (bin.pct / maxPct) * 100) : 0;
          const isAlertBin = bin.maxMph >= thresholdMph && bin.minMph >= thresholdMph * 0.8;
          const rangeLabel =
            unit === WindUnit.KNOTS
              ? bin.maxMph >= 999
                ? `${Math.round(convertWindFromMph(bin.minMph, unit))}+ kt`
                : `${Math.round(convertWindFromMph(bin.minMph, unit))}–${Math.round(convertWindFromMph(bin.maxMph, unit))} kt`
              : `${bin.label} mph`;

          return (
            <div key={bin.label} className="flex items-center gap-3 text-xs">
              <span className="w-16 font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                {rangeLabel}
              </span>
              <div className="flex-1 h-4 rounded-md bg-[#F4F6FA] dark:bg-[#0B0F17] overflow-hidden">
                <div
                  className={`h-full rounded-md transition-all duration-300 ${
                    isAlertBin
                      ? 'bg-rose-500/85'
                      : metric === 'gust'
                      ? 'bg-amber-500/80 dark:bg-amber-400/80'
                      : 'bg-sky-500/80 dark:bg-sky-400/80'
                  }`}
                  style={{ width: `${widthPct}%` }}
                />
              </div>
              <span className="w-12 text-right font-mono-tabular text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                {sampleCount24h > 0 ? `${bin.pct.toFixed(0)}%` : '--'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const DashboardCalibratedRainCard: React.FC<{
  rawRainTodayIn: number;
  rawLiveRainRateInHr: number;
  todayCalibratedBaseIn: number;
  rainCalibrationTrim: number;
  isLiveData: boolean;
  onRainTrimChanged: (trim: number) => void;
}> = ({
  rawRainTodayIn,
  rawLiveRainRateInHr,
  todayCalibratedBaseIn,
  rainCalibrationTrim,
  isLiveData,
  onRainTrimChanged,
}) => {
  const effectiveBase = todayCalibratedBaseIn > 0 ? todayCalibratedBaseIn : rawRainTodayIn;
  const calibratedTotalIn = effectiveBase * rainCalibrationTrim;
  const calibratedRateInHr = calibrateRainRate(rawLiveRainRateInHr, rainCalibrationTrim);

  return (
    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Droplets className="w-4 h-4 text-sky-500" />
          <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Gauge-Calibrated Rain
          </h4>
        </div>
        <span className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
          Haptic ×{rainCalibrationTrim.toFixed(2)}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 mt-3">
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Calibrated Today</div>
          <div className="text-lg font-mono-tabular font-bold text-sky-600 dark:text-sky-400 mt-0.5">
            {isLiveData ? `${calibratedTotalIn.toFixed(2)} in` : '--'}
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
            {isLiveData ? `Raw ${rawRainTodayIn.toFixed(2)} in` : 'Raw --'}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Calibrated Rate</div>
          <div className="text-lg font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
            {isLiveData ? `${calibratedRateInHr.toFixed(2)} in/hr` : '--'}
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
            {isLiveData ? `Raw ${rawLiveRainRateInHr.toFixed(2)} in/hr` : 'Raw --'}
          </div>
        </div>
      </div>

      <div className="mt-3 pt-3 border-t border-[#E6ECF5] dark:border-[#1E293B]">
        <div className="flex items-center justify-between text-[11px] mb-1.5">
          <span className="text-slate-500 dark:text-slate-400">Rain Gauge Trim</span>
          <div className="flex items-center gap-2">
            <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
              {rainCalibrationTrim.toFixed(2)}×
            </span>
            {Math.abs(rainCalibrationTrim - 1.0) > 0.005 && (
              <button
                type="button"
                onClick={() => onRainTrimChanged(1.0)}
                className="text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>
        <input
          type="range"
          min={MIN_RAIN_GAUGE_MULTIPLIER}
          max={MAX_RAIN_GAUGE_MULTIPLIER}
          step={0.01}
          value={rainCalibrationTrim}
          onChange={(e) => onRainTrimChanged(Number(e.target.value))}
          className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
          aria-label="Rain calibration gauge multiplier"
        />
      </div>
    </div>
  );
};
