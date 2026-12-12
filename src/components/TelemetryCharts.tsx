import React, { useCallback, useId, useRef, useState } from 'react';
import { HistoryPoint, LightningStrikeEvent, WindUnit } from '../engine/types';
import { convertWindFromMph, degreesToCardinal, windUnitLabel } from '../engine/units';

function formatAxisTime(tsMs: number, spanMs: number): string {
  const d = new Date(tsMs);
  if (spanMs <= 36 * 3600_000) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatTooltipTime(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

interface UseChartScrubberOptions {
  count: number;
  svgWidth: number;
  padLeft: number;
  plotWidth: number;
  isBarChart?: boolean;
}

/**
 * Unified desktop hover + smooth mobile touch/pointer scrubbing hook.
 * Maps horizontal clientX coordinates continuously across the chart container's
 * bounding box to the nearest data point index.
 */
function useChartScrubber({
  count,
  svgWidth,
  padLeft,
  plotWidth,
  isBarChart = false,
}: UseChartScrubberOptions) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const isDraggingRef = useRef(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const el = containerRef.current;
      if (!el || count <= 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;

      const relX = ((clientX - rect.left) / rect.width) * svgWidth;
      const frac = clamp((relX - padLeft) / Math.max(1, plotWidth), 0, 1);

      const idx = isBarChart
        ? Math.min(count - 1, Math.max(0, Math.floor(frac * count)))
        : Math.min(count - 1, Math.max(0, Math.round(frac * Math.max(1, count - 1))));

      setActiveIdx(idx);
    },
    [count, svgWidth, padLeft, plotWidth, isBarChart]
  );

  const stopScrubbing = useCallback(() => {
    isDraggingRef.current = false;
    setIsDragging(false);
    setActiveIdx(null);
  }, []);

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      isDraggingRef.current = true;
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported on synthetic or touch events
      }
      updateFromClientX(e.clientX);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' || isDraggingRef.current) {
        updateFromClientX(e.clientX);
      }
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      isDraggingRef.current = false;
      setIsDragging(false);
      if (e.pointerType !== 'mouse') {
        setActiveIdx(null);
      }
    },
    onPointerCancel: () => {
      stopScrubbing();
    },
    onPointerLeave: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && !isDraggingRef.current) {
        setActiveIdx(null);
      }
    },
    onTouchStart: (e: React.TouchEvent<HTMLDivElement>) => {
      const touch = e.touches[0];
      if (!touch) return;
      isDraggingRef.current = true;
      setIsDragging(true);
      updateFromClientX(touch.clientX);
    },
    onTouchMove: (e: React.TouchEvent<HTMLDivElement>) => {
      const touch = e.touches[0];
      if (!touch) return;
      updateFromClientX(touch.clientX);
    },
    onTouchEnd: () => {
      stopScrubbing();
    },
    onTouchCancel: () => {
      stopScrubbing();
    },
  };

  const safeActiveIdx = activeIdx != null && activeIdx < count ? activeIdx : null;

  return {
    containerRef,
    activeIdx: safeActiveIdx,
    isDragging,
    handlers,
  };
}

export const WindHistoryChart: React.FC<{
  points: HistoryPoint[];
  unit: WindUnit;
  thresholdMph: number;
  title?: string;
}> = ({ points, unit, thresholdMph, title = 'Wind Speed, Gusts & Lulls' }) => {
  const gradId = useId();
  const w = 720;
  const h = 250;
  const pad = { top: 20, right: 20, bottom: 32, left: 46 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const { containerRef, activeIdx, handlers } = useChartScrubber({
    count: points.length,
    svgWidth: w,
    padLeft: pad.left,
    plotWidth: plotW,
  });

  if (points.length < 2) {
    return (
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        <div className="h-[220px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
          Connect your Tempest station to load historical wind trends.
        </div>
      </div>
    );
  }

  const maxSpeedMph = Math.max(
    thresholdMph * 1.15,
    15,
    ...points.map((p) => Math.max(p.gustMph, p.avgMph))
  );
  const minTs = points[0].timestampMs;
  const maxTs = points[points.length - 1].timestampMs;
  const spanMs = Math.max(60_000, maxTs - minTs);

  const xFor = (i: number) => pad.left + (i / (points.length - 1)) * plotW;
  const yFor = (mph: number) => pad.top + plotH - (Math.max(0, mph) / maxSpeedMph) * plotH;

  const gustPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.gustMph)}`).join(' ');
  const avgPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.avgMph)}`).join(' ');
  const lullPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.lullMph)}`).join(' ');
  const gustArea = `${gustPath} L ${xFor(points.length - 1)} ${pad.top + plotH} L ${xFor(0)} ${pad.top + plotH} Z`;
  const thresholdY = yFor(thresholdMph);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    val: convertWindFromMph(maxSpeedMph * f, unit),
    y: pad.top + plotH * (1 - f),
  }));

  const xTickIndices = [0, Math.floor(points.length * 0.33), Math.floor(points.length * 0.66), points.length - 1];
  const hovered = activeIdx != null ? points[activeIdx] : null;
  const uLabel = windUnitLabel(unit);
  const cursorXFrac = activeIdx != null ? xFor(activeIdx) / w : 0;

  return (
    <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          {hovered ? (
            <p className="text-xs font-mono-tabular text-sky-600 dark:text-sky-400 mt-0.5">
              {formatTooltipTime(hovered.timestampMs)} · Gust{' '}
              {convertWindFromMph(hovered.gustMph, unit).toFixed(1)} · Avg{' '}
              {convertWindFromMph(hovered.avgMph, unit).toFixed(1)} · Lull{' '}
              {convertWindFromMph(hovered.lullMph, unit).toFixed(1)} {uLabel} (
              {degreesToCardinal(hovered.directionDeg)})
            </p>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Slide or hover across chart to inspect gust, sustained, lull &amp; bearing
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-amber-500 inline-block" /> Gust
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-sky-500 inline-block" /> Avg
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-emerald-500 inline-block" /> Lull
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-rose-500 inline-block" /> Alert
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        {...handlers}
        className="relative touch-none select-none cursor-crosshair"
      >
        {hovered && activeIdx != null && (
          <div
            className="pointer-events-none absolute top-1 z-20 rounded-xl bg-slate-900/95 dark:bg-slate-950/95 text-white border border-slate-700/80 shadow-lg backdrop-blur-sm px-2.5 py-1.5 text-[11px] font-mono-tabular whitespace-nowrap"
            style={{
              left: `${cursorXFrac * 100}%`,
              transform: `translateX(${-clamp(cursorXFrac, 0.04, 0.96) * 100}%)`,
            }}
          >
            <div className="text-[10px] text-slate-300 font-medium">
              {formatTooltipTime(hovered.timestampMs)} · {degreesToCardinal(hovered.directionDeg)}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-amber-400 font-bold">
                G {convertWindFromMph(hovered.gustMph, unit).toFixed(1)}
              </span>
              <span className="text-sky-400 font-bold">
                A {convertWindFromMph(hovered.avgMph, unit).toFixed(1)}
              </span>
              <span className="text-emerald-400 font-semibold">
                L {convertWindFromMph(hovered.lullMph, unit).toFixed(1)} {uLabel}
              </span>
            </div>
          </div>
        )}

        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block pointer-events-none">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {yTicks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={pad.left}
                y1={t.y}
                x2={w - pad.right}
                y2={t.y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth="1"
              />
              <text
                x={pad.left - 8}
                y={t.y + 3.5}
                textAnchor="end"
                className="fill-slate-400 font-mono text-[10px]"
              >
                {t.val.toFixed(0)}
              </text>
            </g>
          ))}

          {/* Threshold dashed line */}
          {thresholdY >= pad.top && thresholdY <= pad.top + plotH && (
            <line
              x1={pad.left}
              y1={thresholdY}
              x2={w - pad.right}
              y2={thresholdY}
              stroke="#EF4444"
              strokeOpacity="0.65"
              strokeWidth="1.2"
              strokeDasharray="5 4"
            />
          )}

          <path d={gustArea} fill={`url(#${gradId})`} />
          <path d={gustPath} fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinejoin="round" />
          <path d={avgPath} fill="none" stroke="#0EA5E9" strokeWidth="2.2" strokeLinejoin="round" />
          <path
            d={lullPath}
            fill="none"
            stroke="#10B981"
            strokeWidth="1.3"
            strokeDasharray="3 3"
            strokeOpacity="0.8"
          />

          {activeIdx != null && (
            <g>
              <line
                x1={xFor(activeIdx)}
                y1={pad.top}
                x2={xFor(activeIdx)}
                y2={pad.top + plotH}
                className="stroke-sky-500/80 dark:stroke-sky-400/80"
                strokeWidth="1.25"
              />
              <circle
                cx={xFor(activeIdx)}
                cy={yFor(points[activeIdx].gustMph)}
                r="4.5"
                fill="#F59E0B"
                className="stroke-white dark:stroke-[#111827]"
                strokeWidth="1.6"
              />
              <circle
                cx={xFor(activeIdx)}
                cy={yFor(points[activeIdx].avgMph)}
                r="4.5"
                fill="#0EA5E9"
                className="stroke-white dark:stroke-[#111827]"
                strokeWidth="1.6"
              />
              <circle
                cx={xFor(activeIdx)}
                cy={yFor(points[activeIdx].lullMph)}
                r="3.5"
                fill="#10B981"
                className="stroke-white dark:stroke-[#111827]"
                strokeWidth="1.3"
              />
            </g>
          )}

          {xTickIndices.map((idx, i) => (
            <text
              key={i}
              x={xFor(idx)}
              y={h - 8}
              textAnchor={i === 0 ? 'start' : i === xTickIndices.length - 1 ? 'end' : 'middle'}
              className="fill-slate-400 font-mono text-[10px]"
            >
              {formatAxisTime(points[idx].timestampMs, spanMs)}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
};

export const PressureDewPointChart: React.FC<{
  points: HistoryPoint[];
  title?: string;
}> = ({ points, title = 'Sea-Level Pressure & Dew Point' }) => {
  const valid = points.filter((p) => p.pressureInHg != null && p.pressureInHg > 25);
  const w = 720;
  const h = 210;
  const pad = { top: 18, right: 44, bottom: 30, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const { containerRef, activeIdx, handlers } = useChartScrubber({
    count: valid.length,
    svgWidth: w,
    padLeft: pad.left,
    plotWidth: plotW,
  });

  if (valid.length < 2) {
    return (
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        <div className="h-[180px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
          Awaiting calibrated Sea-Level Pressure history...
        </div>
      </div>
    );
  }

  const pVals = valid.map((v) => v.pressureInHg!);
  const minP = Math.min(...pVals) - 0.05;
  const maxP = Math.max(...pVals) + 0.05;
  const pSpan = Math.max(0.1, maxP - minP);

  const dpVals = valid.map((v) => v.dewPointF ?? 50);
  const minDp = Math.min(...dpVals) - 4;
  const maxDp = Math.max(...dpVals) + 4;
  const dpSpan = Math.max(10, maxDp - minDp);

  const xFor = (i: number) => pad.left + (i / (valid.length - 1)) * plotW;
  const yForP = (p: number) => pad.top + plotH - ((p - minP) / pSpan) * plotH;
  const yForDp = (dp: number) => pad.top + plotH - ((dp - minDp) / dpSpan) * plotH;

  const pPath = valid.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yForP(pt.pressureInHg!)}`).join(' ');
  const dpPath = valid
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yForDp(pt.dewPointF ?? 50)}`)
    .join(' ');

  const hovered = activeIdx != null ? valid[activeIdx] : null;
  const spanMs = Math.max(60_000, valid[valid.length - 1].timestampMs - valid[0].timestampMs);
  const cursorXFrac = activeIdx != null ? xFor(activeIdx) / w : 0;

  return (
    <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
            {hovered
              ? `${formatTooltipTime(hovered.timestampMs)} · ${hovered.pressureInHg!.toFixed(2)} inHg · Dew Pt ${hovered.dewPointF?.toFixed(1) ?? '—'}°F`
              : `Range ${Math.min(...pVals).toFixed(2)} – ${Math.max(...pVals).toFixed(2)} inHg · Slide to inspect`}
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-indigo-500 inline-block" /> Pressure (inHg)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-emerald-500 inline-block" /> Dew Point (°F)
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        {...handlers}
        className="relative touch-none select-none cursor-crosshair"
      >
        {hovered && activeIdx != null && (
          <div
            className="pointer-events-none absolute top-1 z-20 rounded-xl bg-slate-900/95 dark:bg-slate-950/95 text-white border border-slate-700/80 shadow-lg backdrop-blur-sm px-2.5 py-1.5 text-[11px] font-mono-tabular whitespace-nowrap"
            style={{
              left: `${cursorXFrac * 100}%`,
              transform: `translateX(${-clamp(cursorXFrac, 0.04, 0.96) * 100}%)`,
            }}
          >
            <div className="text-[10px] text-slate-300 font-medium">
              {formatTooltipTime(hovered.timestampMs)}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-indigo-300 font-bold">
                {hovered.pressureInHg!.toFixed(2)} inHg
              </span>
              <span className="text-emerald-400 font-bold">
                DP {hovered.dewPointF != null ? `${hovered.dewPointF.toFixed(1)}°F` : '—'}
              </span>
            </div>
          </div>
        )}

        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block pointer-events-none">
          {[0, 0.5, 1].map((f, i) => {
            const y = pad.top + plotH * (1 - f);
            return (
              <g key={i}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={w - pad.right}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeWidth="1"
                />
                <text x={pad.left - 6} y={y + 3} textAnchor="end" className="fill-indigo-500 font-mono text-[10px]">
                  {(minP + pSpan * f).toFixed(2)}
                </text>
                <text x={w - pad.right + 6} y={y + 3} textAnchor="start" className="fill-emerald-500 font-mono text-[10px]">
                  {(minDp + dpSpan * f).toFixed(0)}°
                </text>
              </g>
            );
          })}

          <path d={pPath} fill="none" stroke="#6366F1" strokeWidth="2.2" strokeLinejoin="round" />
          <path
            d={dpPath}
            fill="none"
            stroke="#10B981"
            strokeWidth="1.8"
            strokeDasharray="4 3"
            strokeLinejoin="round"
          />

          {activeIdx != null && (
            <g>
              <line
                x1={xFor(activeIdx)}
                y1={pad.top}
                x2={xFor(activeIdx)}
                y2={pad.top + plotH}
                className="stroke-indigo-400/85"
                strokeWidth="1.25"
              />
              <circle
                cx={xFor(activeIdx)}
                cy={yForP(valid[activeIdx].pressureInHg!)}
                r="4.5"
                fill="#6366F1"
                className="stroke-white dark:stroke-[#111827]"
                strokeWidth="1.6"
              />
              {valid[activeIdx].dewPointF != null && (
                <circle
                  cx={xFor(activeIdx)}
                  cy={yForDp(valid[activeIdx].dewPointF!)}
                  r="4"
                  fill="#10B981"
                  className="stroke-white dark:stroke-[#111827]"
                  strokeWidth="1.5"
                />
              )}
            </g>
          )}

          {[0, Math.floor(valid.length / 2), valid.length - 1].map((idx, i) => (
            <text
              key={i}
              x={xFor(idx)}
              y={h - 6}
              textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}
              className="fill-slate-400 font-mono text-[10px]"
            >
              {formatAxisTime(valid[idx].timestampMs, spanMs)}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
};

export const RainAccumulationChart: React.FC<{
  points: HistoryPoint[];
  rainCalibrationTrim: number;
}> = ({ points, rainCalibrationTrim }) => {
  const w = 720;
  const h = 190;
  const pad = { top: 18, right: 16, bottom: 28, left: 46 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const { containerRef, activeIdx, handlers } = useChartScrubber({
    count: points.length,
    svgWidth: w,
    padLeft: pad.left,
    plotWidth: plotW,
    isBarChart: true,
  });

  if (points.length === 0) {
    return (
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Precipitation Accumulation (Raw vs Calibrated)
        </h3>
        <div className="h-[150px] flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
          No precipitation intervals in this window.
        </div>
      </div>
    );
  }

  const maxBucketIn = Math.max(
    0.05,
    ...points.map((p) => Math.max(p.rawRainIn, p.calibratedRainBaseIn * rainCalibrationTrim))
  );
  const totalRaw = points.reduce((a, p) => a + p.rawRainIn, 0);
  const totalCal = points.reduce((a, p) => a + p.calibratedRainBaseIn * rainCalibrationTrim, 0);
  const barW = Math.max(4, plotW / points.length - 4);
  const hovered = activeIdx != null ? points[activeIdx] : null;
  const spanMs = Math.max(60_000, points[points.length - 1].timestampMs - points[0].timestampMs);
  const barCenterX = (i: number) => pad.left + ((i + 0.5) / points.length) * plotW;
  const cursorXFrac = activeIdx != null ? barCenterX(activeIdx) / w : 0;

  return (
    <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Precipitation Accumulation
          </h3>
          <p className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 mt-0.5">
            {hovered
              ? `${formatTooltipTime(hovered.timestampMs)} · Raw ${hovered.rawRainIn.toFixed(3)} in · Cal ${(hovered.calibratedRainBaseIn * rainCalibrationTrim).toFixed(3)} in`
              : `Total Raw ${totalRaw.toFixed(2)} in · Calibrated ${totalCal.toFixed(2)} in (×${rainCalibrationTrim.toFixed(2)})`}
          </p>
        </div>
      </div>

      <div
        ref={containerRef}
        {...handlers}
        className="relative touch-none select-none cursor-crosshair"
      >
        {hovered && activeIdx != null && (
          <div
            className="pointer-events-none absolute top-1 z-20 rounded-xl bg-slate-900/95 dark:bg-slate-950/95 text-white border border-slate-700/80 shadow-lg backdrop-blur-sm px-2.5 py-1.5 text-[11px] font-mono-tabular whitespace-nowrap"
            style={{
              left: `${cursorXFrac * 100}%`,
              transform: `translateX(${-clamp(cursorXFrac, 0.04, 0.96) * 100}%)`,
            }}
          >
            <div className="text-[10px] text-slate-300 font-medium">
              {formatTooltipTime(hovered.timestampMs)}
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-sky-400 font-bold">
                Cal {(hovered.calibratedRainBaseIn * rainCalibrationTrim).toFixed(3)} in
              </span>
              <span className="text-cyan-300 font-semibold">
                Raw {hovered.rawRainIn.toFixed(3)} in
              </span>
            </div>
          </div>
        )}

        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto block pointer-events-none">
          {[0, 0.5, 1].map((f, i) => {
            const y = pad.top + plotH * (1 - f);
            return (
              <g key={i}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={w - pad.right}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeWidth="1"
                />
                <text x={pad.left - 6} y={y + 3} textAnchor="end" className="fill-slate-400 font-mono text-[10px]">
                  {(maxBucketIn * f).toFixed(2)}
                </text>
              </g>
            );
          })}

          {points.map((pt, i) => {
            const x = pad.left + (i / points.length) * plotW + 2;
            const calVal = pt.calibratedRainBaseIn * rainCalibrationTrim;
            const calH = (calVal / maxBucketIn) * plotH;
            const rawH = (pt.rawRainIn / maxBucketIn) * plotH;
            const isSelected = activeIdx === i;
            return (
              <g key={pt.timestampMs}>
                <rect
                  x={x}
                  y={pad.top + plotH - calH}
                  width={barW}
                  height={Math.max(0, calH)}
                  rx="2"
                  fill="#0EA5E9"
                  fillOpacity={isSelected ? 1 : 0.72}
                />
                <rect
                  x={x}
                  y={pad.top + plotH - rawH}
                  width={barW * 0.5}
                  height={Math.max(0, rawH)}
                  rx="1.5"
                  fill="#38BDF8"
                />
              </g>
            );
          })}

          {activeIdx != null && (
            <line
              x1={barCenterX(activeIdx)}
              y1={pad.top}
              x2={barCenterX(activeIdx)}
              y2={pad.top + plotH}
              className="stroke-sky-500/80 dark:stroke-sky-400/80"
              strokeWidth="1.25"
            />
          )}

          {[0, Math.floor(points.length / 2), points.length - 1].map((idx, i) => (
            <text
              key={i}
              x={pad.left + (idx / Math.max(1, points.length - 1)) * plotW}
              y={h - 6}
              textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}
              className="fill-slate-400 font-mono text-[10px]"
            >
              {formatAxisTime(points[idx].timestampMs, spanMs)}
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
};

export const LightningRadarChart: React.FC<{
  strikes: LightningStrikeEvent[];
  alertDistanceMi: number;
  closestStrikeMi: number | null;
}> = ({ strikes, alertDistanceMi, closestStrikeMi }) => {
  const size = 220;
  const cx = size / 2;
  const cy = size / 2;
  const maxMi = 40;
  const maxR = 92;
  const rings = [10, 20, 30, 40];
  const alertR = (Math.min(maxMi, alertDistanceMi) / maxMi) * maxR;

  return (
    <div className="flex flex-col items-center">
      <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[220px] h-auto">
        {rings.map((mi) => {
          const r = (mi / maxMi) * maxR;
          return (
            <g key={mi}>
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth="1"
              />
              <text
                x={cx + 3}
                y={cy - r + 10}
                className="fill-slate-400 font-mono text-[8.5px]"
              >
                {mi}mi
              </text>
            </g>
          );
        })}

        {/* Alert Threshold Radius */}
        <circle
          cx={cx}
          cy={cy}
          r={alertR}
          fill="#EF4444"
          fillOpacity="0.08"
          stroke="#EF4444"
          strokeWidth="1.4"
          strokeDasharray="4 3"
        />

        {/* Closest strike distance ring */}
        {closestStrikeMi != null && closestStrikeMi <= maxMi && (
          <circle
            cx={cx}
            cy={cy}
            r={(closestStrikeMi / maxMi) * maxR}
            fill="none"
            stroke="#F59E0B"
            strokeWidth="2"
          />
        )}

        {/* Strike markers distributed around distance ring */}
        {strikes.slice(-15).map((s, idx) => {
          const r = (Math.min(maxMi, s.distanceMi) / maxMi) * maxR;
          const angle = ((idx * 137.5) * Math.PI) / 180;
          const x = cx + r * Math.cos(angle);
          const y = cy + r * Math.sin(angle);
          const insideAlert = s.distanceMi <= alertDistanceMi;
          return (
            <circle
              key={`${s.timestampMs}_${idx}`}
              cx={x}
              cy={y}
              r={insideAlert ? 4.5 : 3.2}
              fill={insideAlert ? '#EF4444' : '#F59E0B'}
              fillOpacity="0.9"
            />
          );
        })}

        {/* Station center dot */}
        <circle cx={cx} cy={cy} r="4" fill="#0EA5E9" />
      </svg>
      <p className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-1">
        Alert Radius: {alertDistanceMi.toFixed(0)} mi
      </p>
    </div>
  );
};
