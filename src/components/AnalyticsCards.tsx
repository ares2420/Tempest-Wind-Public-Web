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

export const RecentGustHistoryBar: React.FC<{
  samples: WindSample[];
  thresholdMph: number;
  unit: WindUnit;
}> = ({ samples, thresholdMph, unit }) => {
  const recent = samples.slice(-24);
  const maxVal = Math.max(
    thresholdMph * 0.8,
    12,
    ...recent.map((s) => Math.max(s.gustMph, s.sustainedMph))
  );
  const thresholdPct = Math.min(100, (thresholdMph / maxVal) * 100);

  return (
    <div className="w-full rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/65 border border-[#E6ECF5] dark:border-[#1E293B] px-3.5 py-3">
      <div className="flex items-center justify-between text-[11px] mb-2">
        <span className="font-medium text-slate-600 dark:text-slate-400">Recent Gust Trace</span>
        <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
          Alert ≥ {formatWindValue(thresholdMph, unit, 0)} {windUnitLabel(unit)}
        </span>
      </div>

      <div className="relative h-12 flex items-end gap-1">
        {/* Alert threshold reference hairline */}
        <div
          className="absolute left-0 right-0 border-t border-dashed border-rose-500/50 pointer-events-none"
          style={{ bottom: `${thresholdPct}%` }}
        />

        {recent.length === 0 ? (
          <div className="w-full h-full flex items-center justify-center text-[11px] text-slate-400 dark:text-slate-600 font-mono">
            Awaiting rapid wind samples...
          </div>
        ) : (
          recent.map((s, idx) => {
            const gustH = Math.max(6, (s.gustMph / maxVal) * 100);
            const sustH = Math.max(4, (s.sustainedMph / maxVal) * 100);
            const isAlert = s.gustMph >= thresholdMph;
            return (
              <div
                key={`${s.timestampMs}_${idx}`}
                className="flex-1 h-full flex items-end relative group"
                title={`Gust ${formatWindValue(s.gustMph, unit)} / Avg ${formatWindValue(s.sustainedMph, unit)} ${windUnitLabel(unit)}`}
              >
                <div
                  className={`w-full rounded-t-sm transition-all duration-300 ${
                    isAlert ? 'bg-rose-500/80' : 'bg-amber-500/55 dark:bg-amber-400/50'
                  }`}
                  style={{ height: `${Math.min(100, gustH)}%` }}
                />
                <div
                  className="absolute bottom-0 left-0 right-0 rounded-t-sm bg-sky-500/85 dark:bg-sky-400/85 transition-all duration-300"
                  style={{ height: `${Math.min(100, sustH)}%` }}
                />
              </div>
            );
          })
        )}
      </div>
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

      <div className="grid grid-cols-2 gap-3 mt-4">
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Est. 10m Sustained</div>
          <div className="flex items-baseline gap-1.5 mt-1">
            <span className="text-2xl font-mono-tabular font-bold text-slate-900 dark:text-slate-100">
              {isLiveData ? formatWindValue(est.estSustainedMph, unit) : '--'}
            </span>
            <span className="text-xs font-mono text-slate-500">{uLabel}</span>
          </div>
          <div className="text-[11px] font-mono-tabular text-sky-600 dark:text-sky-400 mt-0.5">
            {isLiveData
              ? `${est.sustainedDeltaMph >= 0 ? '+' : ''}${convertWindFromMph(est.sustainedDeltaMph, unit).toFixed(1)} ${uLabel} vs raw`
              : 'WMO log-law model'}
          </div>
        </div>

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
              ? `${displayPeak10mDeltaMph >= 0 ? '+' : ''}${convertWindFromMph(displayPeak10mDeltaMph, unit).toFixed(1)} ${uLabel} vs raw`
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
