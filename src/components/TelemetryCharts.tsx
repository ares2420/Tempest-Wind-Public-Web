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
  expandable?: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  expandedPoints?: HistoryPoint[];
  overlayPoints?: HistoryPoint[];
  expandedOverlayPoints?: HistoryPoint[];
  showOverlay?: boolean;
  headerControls?: React.ReactNode;
  isLoading?: boolean;
}> = ({
  points,
  unit,
  thresholdMph,
  title = 'Wind Speed, Gusts & Lulls',
  expandable = false,
  isExpanded = false,
  onToggleExpand,
  expandedPoints,
  overlayPoints,
  expandedOverlayPoints,
  showOverlay = false,
  headerControls,
  isLoading = false,
}) => {
  const gradId = useId();
  const useExpandedSeries = isExpanded && expandedPoints && expandedPoints.length >= 2;
  const activePoints = useExpandedSeries ? expandedPoints! : points;
  const rawActiveOverlay = useExpandedSeries
    ? expandedOverlayPoints && expandedOverlayPoints.length === activePoints.length
      ? expandedOverlayPoints
      : undefined
    : overlayPoints && overlayPoints.length === activePoints.length
    ? overlayPoints
    : undefined;
  const activeOverlayPoints = showOverlay ? rawActiveOverlay : undefined;
  const hasOverlay = Boolean(activeOverlayPoints && activeOverlayPoints.length === activePoints.length);

  const w = 720;
  const h = isExpanded ? 460 : 265;
  const pad = isExpanded
    ? { top: 24, right: 24, bottom: 38, left: 54 }
    : { top: 20, right: 20, bottom: 34, left: 50 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const { containerRef, activeIdx, handlers } = useChartScrubber({
    count: activePoints.length,
    svgWidth: w,
    padLeft: pad.left,
    plotWidth: plotW,
  });

  const expandButton =
    expandable && onToggleExpand ? (
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={isExpanded}
        aria-label={isExpanded ? 'Collapse Daily Wind Trends' : 'Expand Daily Wind Trends'}
        title={isExpanded ? 'Collapse chart' : 'Expand chart for detailed inspection'}
        className={`inline-flex items-center justify-center min-w-[30px] h-7 px-2.5 rounded-full text-sm font-mono font-bold border transition-colors cursor-pointer ${
          isExpanded
            ? 'bg-slate-900 text-white border-slate-900 dark:bg-sky-400 dark:text-slate-950 dark:border-sky-400 hover:opacity-90'
            : 'bg-[#EEF2F7] dark:bg-[#1A2234] border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-600 dark:hover:text-sky-400'
        }`}
      >
        {isExpanded ? '−' : '+'}
      </button>
    ) : null;

  if (activePoints.length < 2) {
    return (
      <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 transition-all duration-300">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          <div className="flex flex-wrap items-center gap-2">
            {headerControls}
            {expandButton}
          </div>
        </div>
        <div
          className={`${
            isExpanded ? 'h-[360px]' : 'h-[220px]'
          } flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 transition-all duration-300`}
        >
          {isLoading
            ? 'Syncing historical wind observations from Tempest REST API...'
            : 'Connect your Tempest station to load historical wind trends.'}
        </div>
      </div>
    );
  }

  const uLabel = windUnitLabel(unit);
  const thresholdDisplay = convertWindFromMph(thresholdMph, unit);
  const rawMaxDisplay = Math.max(
    0,
    ...activePoints.map((p) => convertWindFromMph(Math.max(p.gustMph, p.avgMph), unit))
  );
  const overlayMaxDisplay = hasOverlay
    ? Math.max(
        0,
        ...activeOverlayPoints!.map((p) =>
          convertWindFromMph(Math.max(p.gustMph, p.avgMph), unit)
        )
      )
    : 0;
  const peakNeededDisplay = Math.max(rawMaxDisplay, overlayMaxDisplay, thresholdDisplay * 1.12, 15);
  const majorStep =
    peakNeededDisplay <= 35 ? 5 : peakNeededDisplay <= 75 ? 10 : peakNeededDisplay <= 120 ? 15 : 20;
  let yMaxDisplay = Math.ceil(peakNeededDisplay / majorStep) * majorStep;
  if (yMaxDisplay - peakNeededDisplay < majorStep * 0.15) {
    yMaxDisplay += majorStep;
  }

  const minTs = activePoints[0].timestampMs;
  const maxTs = activePoints[activePoints.length - 1].timestampMs;
  const spanMs = Math.max(60_000, maxTs - minTs);

  const xFor = (i: number) => pad.left + (i / (activePoints.length - 1)) * plotW;
  const yForDisplay = (valDisplay: number) =>
    pad.top + plotH - (Math.max(0, valDisplay) / Math.max(1, yMaxDisplay)) * plotH;
  const yFor = (mph: number) => yForDisplay(convertWindFromMph(mph, unit));

  const gustPath = activePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.gustMph)}`)
    .join(' ');
  const avgPath = activePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.avgMph)}`)
    .join(' ');
  const lullPath = activePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.lullMph)}`)
    .join(' ');
  const gustArea = `${gustPath} L ${xFor(activePoints.length - 1)} ${pad.top + plotH} L ${xFor(0)} ${pad.top + plotH} Z`;

  const overlayGustPath = hasOverlay
    ? activeOverlayPoints!
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.gustMph)}`)
        .join(' ')
    : '';
  const overlayAvgPath = hasOverlay
    ? activeOverlayPoints!
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i)} ${yFor(p.avgMph)}`)
        .join(' ')
    : '';

  const thresholdY = yFor(thresholdMph);

  // Crisp round Y-axis ticks (e.g. 0, 5, 10, 15, 20, 25...) with finer half-step grid lines when expanded
  const tickStep = isExpanded ? majorStep / 2 : majorStep;
  const yTicks: Array<{ val: number; y: number; isMinor: boolean }> = [];
  const stepCount = Math.round(yMaxDisplay / tickStep);
  for (let i = 0; i <= stepCount; i++) {
    const val = i * tickStep;
    const isMinor = isExpanded && i % 2 === 1;
    yTicks.push({
      val,
      y: yForDisplay(val),
      isMinor,
    });
  }

  const xTickIndices = isExpanded
    ? [0, 1, 2, 3, 4, 5, 6].map((step) =>
        Math.min(activePoints.length - 1, Math.round((step / 6) * (activePoints.length - 1)))
      )
    : [
        0,
        Math.floor(activePoints.length * 0.33),
        Math.floor(activePoints.length * 0.66),
        activePoints.length - 1,
      ];

  const hovered = activeIdx != null ? activePoints[activeIdx] : null;
  const hoveredOverlay =
    hasOverlay && activeIdx != null ? activeOverlayPoints![activeIdx] : null;

  // Expanded inspection summary statistics
  let peakGustPt = activePoints[0];
  let sumAvgMph = 0;
  let minLullMph = Infinity;
  for (const pt of activePoints) {
    if (pt.gustMph > peakGustPt.gustMph) peakGustPt = pt;
    sumAvgMph += pt.avgMph;
    if (pt.lullMph < minLullMph) minLullMph = pt.lullMph;
  }
  const meanAvgMph = sumAvgMph / activePoints.length;
  const gustFactor = meanAvgMph >= 0.5 ? peakGustPt.gustMph / meanAvgMph : null;

  let peakOverlayGustMph = 0;
  let meanOverlayAvgMph = 0;
  if (hasOverlay) {
    let sumOv = 0;
    for (const pt of activeOverlayPoints!) {
      if (pt.gustMph > peakOverlayGustMph) peakOverlayGustMph = pt.gustMph;
      sumOv += pt.avgMph;
    }
    meanOverlayAvgMph = sumOv / activeOverlayPoints!.length;
  }

  return (
    <div
      className={`rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5 transition-all duration-300 ${
        isExpanded ? 'col-span-full ring-1 ring-sky-500/25 shadow-sm' : ''
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5 mb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            {isLoading && (
              <span className="text-[10px] font-mono text-sky-600 dark:text-sky-400">
                Syncing…
              </span>
            )}
          </div>
          {hovered ? (
            <p className="text-xs font-mono-tabular text-sky-600 dark:text-sky-400 mt-0.5">
              {formatTooltipTime(hovered.timestampMs)} ({Math.round(hovered.directionDeg)}°{' '}
              {degreesToCardinal(hovered.directionDeg)}) · Raw G{' '}
              {convertWindFromMph(hovered.gustMph, unit).toFixed(1)} / A{' '}
              {convertWindFromMph(hovered.avgMph, unit).toFixed(1)} / L{' '}
              {convertWindFromMph(hovered.lullMph, unit).toFixed(1)}
              {hoveredOverlay
                ? ` · 10m G ${convertWindFromMph(hoveredOverlay.gustMph, unit).toFixed(1)} / A ${convertWindFromMph(hoveredOverlay.avgMph, unit).toFixed(1)}`
                : ''}{' '}
              {uLabel}
            </p>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {hasOverlay
                ? 'Slide or hover across chart to compare Raw backyard vs 10m Open-Terrain estimates'
                : 'Slide or hover across chart to inspect gust, sustained, lull & bearing'}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {headerControls}
          {expandButton}
        </div>
      </div>

      {/* Clear 6-Series Legend Row */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-3">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-amber-500 rounded-full inline-block" /> Gust
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-sky-500 rounded-full inline-block" /> Avg
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0 border-t-2 border-dashed border-emerald-500 inline-block" /> Lull
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0 border-t-2 border-dashed border-rose-500 inline-block" /> Alert
        </span>
        {hasOverlay && (
          <>
            <span className="inline-flex items-center gap-1.5 text-purple-600 dark:text-purple-300">
              <span className="w-3 h-0.5 bg-purple-500 rounded-full inline-block" /> 10m Open Gust
            </span>
            <span className="inline-flex items-center gap-1.5 text-cyan-600 dark:text-cyan-300">
              <span className="w-3 h-0 border-t-2 border-dashed border-cyan-400 inline-block" /> 10m Open Avg
            </span>
          </>
        )}
      </div>

      <div
        ref={containerRef}
        {...handlers}
        className="relative touch-none select-none cursor-crosshair"
      >
        <svg
          viewBox={`0 0 ${w} ${h}`}
          className="w-full h-auto block pointer-events-none transition-all duration-300"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.22" />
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
                className={
                  t.isMinor
                    ? 'stroke-slate-200/70 dark:stroke-slate-800/70'
                    : 'stroke-slate-200 dark:stroke-slate-800'
                }
                strokeWidth={t.isMinor ? '0.8' : '1'}
                strokeDasharray={t.isMinor ? '3 3' : undefined}
              />
              <text
                x={pad.left - 8}
                y={t.y + 4}
                textAnchor="end"
                className={`fill-slate-500 dark:fill-slate-400 font-mono ${
                  t.isMinor ? 'text-[10px] opacity-75' : 'text-[12px] font-semibold'
                }`}
              >
                {Number.isInteger(t.val) ? t.val.toFixed(0) : t.val.toFixed(1)}
              </text>
            </g>
          ))}

          {/* Red dashed Alert Threshold line with left-anchored Alert: XX mph label */}
          {thresholdY >= pad.top && thresholdY <= pad.top + plotH && (
            <g>
              <line
                x1={pad.left}
                y1={thresholdY}
                x2={w - pad.right}
                y2={thresholdY}
                stroke="#EF4444"
                strokeOpacity="0.78"
                strokeWidth="1.4"
                strokeDasharray="6 4"
              />
              <text
                x={pad.left + 12}
                y={Math.max(pad.top + 11, thresholdY - 5)}
                textAnchor="start"
                className="fill-rose-500 dark:fill-rose-400 font-mono text-[10.5px] font-bold"
              >
                Alert: {Math.round(thresholdDisplay)} {uLabel}
              </text>
            </g>
          )}

          {/* Raw Backyard Wind Series */}
          <path d={gustArea} fill={`url(#${gradId})`} />
          <path
            d={gustPath}
            fill="none"
            stroke="#F59E0B"
            strokeWidth={isExpanded ? '2.2' : '2'}
            strokeLinejoin="round"
          />
          <path
            d={avgPath}
            fill="none"
            stroke="#0EA5E9"
            strokeWidth={isExpanded ? '2.4' : '2.1'}
            strokeLinejoin="round"
          />
          <path
            d={lullPath}
            fill="none"
            stroke="#10B981"
            strokeWidth="1.4"
            strokeDasharray="3 3"
            strokeOpacity="0.85"
          />

          {/* 10m Open-Terrain Estimated Overlay Series (Purple Gust + Dashed Cyan Avg) */}
          {hasOverlay && (
            <g>
              <path
                d={overlayGustPath}
                fill="none"
                stroke="#A855F7"
                strokeWidth={isExpanded ? '2.4' : '2.1'}
                strokeLinejoin="round"
                strokeOpacity="0.95"
              />
              <path
                d={overlayAvgPath}
                fill="none"
                stroke="#06B6D4"
                strokeWidth={isExpanded ? '2' : '1.75'}
                strokeDasharray="5 3"
                strokeLinejoin="round"
                strokeOpacity="0.92"
              />
            </g>
          )}

          {activeIdx != null && (
            <g>
              <line
                x1={xFor(activeIdx)}
                y1={pad.top}
                x2={xFor(activeIdx)}
                y2={pad.top + plotH}
                className="stroke-sky-500/80 dark:stroke-sky-400/80"
                strokeWidth={isExpanded ? '1.5' : '1.25'}
              />
              {hoveredOverlay && (
                <>
                  <circle
                    cx={xFor(activeIdx)}
                    cy={yFor(hoveredOverlay.gustMph)}
                    r={isExpanded ? '5.5' : '4.5'}
                    fill="#A855F7"
                    className="stroke-white dark:stroke-[#111827]"
                    strokeWidth="1.8"
                  />
                  <circle
                    cx={xFor(activeIdx)}
                    cy={yFor(hoveredOverlay.avgMph)}
                    r={isExpanded ? '4.8' : '4'}
                    fill="#06B6D4"
                    className="stroke-white dark:stroke-[#111827]"
                    strokeWidth="1.6"
                  />
                </>
              )}
              <circle
                cx={xFor(activeIdx)}
                cy={yFor(activePoints[activeIdx].gustMph)}
                r={isExpanded ? '5.5' : '4.5'}
                fill="#F59E0B"
                className="stroke-white dark:stroke-[#111827]"
                strokeWidth="1.8"
              />
              <circle
                cx={xFor(activeIdx)}
                cy={yFor(activePoints[activeIdx].avgMph)}
                r={isExpanded ? '5.5' : '4.5'}
                fill="#0EA5E9"
                className="stroke-white dark:stroke-[#111827]"
                strokeWidth="1.8"
              />
              <circle
                cx={xFor(activeIdx)}
                cy={yFor(activePoints[activeIdx].lullMph)}
                r={isExpanded ? '4.5' : '3.5'}
                fill="#10B981"
                className="stroke-white dark:stroke-[#111827]"
                strokeWidth="1.5"
              />
            </g>
          )}

          {xTickIndices.map((idx, i) => (
            <text
              key={i}
              x={xFor(idx)}
              y={h - 10}
              textAnchor={i === 0 ? 'start' : i === xTickIndices.length - 1 ? 'end' : 'middle'}
              className="fill-slate-500 dark:fill-slate-400 font-mono text-[10.5px]"
            >
              {formatAxisTime(activePoints[idx].timestampMs, spanMs)}
            </text>
          ))}

          {/* Highest-layer SVG Scrubbing Crosshair Tooltip (clamped & left-flipping near right edge) */}
          {hovered && activeIdx != null && (() => {
            const cursorX = xFor(activeIdx);
            const boxW = hoveredOverlay ? 245 : 210;
            const boxH = 56;
            const rawBoxX =
              cursorX > w - (boxW + 15) ? cursorX - (boxW + 10) : cursorX + 12;
            const boxX = clamp(rawBoxX, 8, w - boxW - 8);
            const boxY = pad.top + 4;
            const unitUpper = uLabel.toUpperCase();
            const rawGustStr = convertWindFromMph(hovered.gustMph, unit).toFixed(1);
            const rawAvgStr = convertWindFromMph(hovered.avgMph, unit).toFixed(1);
            const rawLullStr = convertWindFromMph(hovered.lullMph, unit).toFixed(1);
            const openGustStr = hoveredOverlay
              ? convertWindFromMph(hoveredOverlay.gustMph, unit).toFixed(1)
              : '';
            const openAvgStr = hoveredOverlay
              ? convertWindFromMph(hoveredOverlay.avgMph, unit).toFixed(1)
              : '';

            return (
              <g className="pointer-events-none">
                <rect
                  x={boxX}
                  y={boxY}
                  width={boxW}
                  height={boxH}
                  rx={8}
                  fill="#0B1218"
                  fillOpacity="0.96"
                  stroke="#334155"
                  strokeWidth="1"
                />
                <text
                  x={boxX + 12}
                  y={boxY + 14}
                  fill="#CBD5E1"
                  fontSize="9.5"
                  fontWeight="600"
                  className="font-mono"
                >
                  {formatTooltipTime(hovered.timestampMs)} · {Math.round(hovered.directionDeg)}°{' '}
                  {degreesToCardinal(hovered.directionDeg)}
                </text>
                <line
                  x1={boxX + 10}
                  y1={boxY + 20}
                  x2={boxX + boxW - 10}
                  y2={boxY + 20}
                  stroke="#334155"
                  strokeWidth="0.75"
                />

                {hoveredOverlay ? (
                  <>
                    {/* Left Column: RAW */}
                    <text
                      x={boxX + 12}
                      y={boxY + 33}
                      fill="#94A3B8"
                      fontSize="8.5"
                      fontWeight="700"
                      letterSpacing="0.4"
                      className="font-mono"
                    >
                      RAW ({unitUpper})
                    </text>
                    <text
                      x={boxX + 12}
                      y={boxY + 47}
                      fontSize="9"
                      className="font-mono"
                    >
                      <tspan fill="#FBBF24" fontWeight="700">
                        G {rawGustStr}
                      </tspan>
                      <tspan fill="#64748B"> • </tspan>
                      <tspan fill="#38BDF8" fontWeight="700">
                        A {rawAvgStr}
                      </tspan>
                      <tspan fill="#64748B"> • </tspan>
                      <tspan fill="#34D399" fontWeight="600">
                        L {rawLullStr}
                      </tspan>
                    </text>

                    {/* Column Separator */}
                    <line
                      x1={boxX + 132}
                      y1={boxY + 25}
                      x2={boxX + 132}
                      y2={boxY + 50}
                      stroke="#334155"
                      strokeWidth="0.75"
                    />

                    {/* Right Column: 10M OPEN */}
                    <text
                      x={boxX + 138}
                      y={boxY + 33}
                      fill="#D8B4FE"
                      fontSize="8.5"
                      fontWeight="700"
                      letterSpacing="0.4"
                      className="font-mono"
                    >
                      10M OPEN ({unitUpper})
                    </text>
                    <text
                      x={boxX + 138}
                      y={boxY + 47}
                      fontSize="9"
                      className="font-mono"
                    >
                      <tspan fill="#C084FC" fontWeight="700">
                        G {openGustStr}
                      </tspan>
                      <tspan fill="#64748B"> • </tspan>
                      <tspan fill="#22D3EE" fontWeight="700">
                        A {openAvgStr}
                      </tspan>
                    </text>
                  </>
                ) : (
                  <>
                    <text
                      x={boxX + 12}
                      y={boxY + 33}
                      fill="#94A3B8"
                      fontSize="8.5"
                      fontWeight="700"
                      letterSpacing="0.4"
                      className="font-mono"
                    >
                      WIND ({unitUpper})
                    </text>
                    <text
                      x={boxX + 12}
                      y={boxY + 47}
                      fontSize="9.5"
                      className="font-mono"
                    >
                      <tspan fill="#FBBF24" fontWeight="700">
                        G {rawGustStr}
                      </tspan>
                      <tspan fill="#64748B"> • </tspan>
                      <tspan fill="#38BDF8" fontWeight="700">
                        A {rawAvgStr}
                      </tspan>
                      <tspan fill="#64748B"> • </tspan>
                      <tspan fill="#34D399" fontWeight="600">
                        L {rawLullStr}
                      </tspan>
                    </text>
                  </>
                )}
              </g>
            );
          })()}
        </svg>
      </div>

      {/* Expanded Peak & Average Inspection Summary Strip */}
      {isExpanded && (
        <div className="mt-4 pt-3.5 border-t border-[#E6ECF5] dark:border-[#1E293B] grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] px-3 py-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Peak Gust {hasOverlay ? '(Raw / 10m)' : ''}
            </div>
            <div className="text-sm font-mono-tabular font-bold text-amber-600 dark:text-amber-400 mt-0.5">
              {convertWindFromMph(peakGustPt.gustMph, unit).toFixed(1)}
              {hasOverlay && (
                <span className="text-purple-600 dark:text-purple-400">
                  {' '}
                  / {convertWindFromMph(peakOverlayGustMph, unit).toFixed(1)}
                </span>
              )}{' '}
              {uLabel}{' '}
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {degreesToCardinal(peakGustPt.directionDeg)}
              </span>
            </div>
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {formatTooltipTime(peakGustPt.timestampMs)}
            </div>
          </div>

          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] px-3 py-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Mean Avg {hasOverlay ? '(Raw / 10m)' : ''}
            </div>
            <div className="text-sm font-mono-tabular font-bold text-sky-600 dark:text-sky-400 mt-0.5">
              {convertWindFromMph(meanAvgMph, unit).toFixed(1)}
              {hasOverlay && (
                <span className="text-cyan-600 dark:text-cyan-400">
                  {' '}
                  / {convertWindFromMph(meanOverlayAvgMph, unit).toFixed(1)}
                </span>
              )}{' '}
              {uLabel}
            </div>
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              Window average
            </div>
          </div>

          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] px-3 py-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Lowest Lull
            </div>
            <div className="text-sm font-mono-tabular font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
              {convertWindFromMph(Number.isFinite(minLullMph) ? minLullMph : 0, unit).toFixed(1)}{' '}
              {uLabel}
            </div>
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              Minimum calm trough
            </div>
          </div>

          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] px-3 py-2.5">
            <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Gust Factor / Bins
            </div>
            <div className="text-sm font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {gustFactor != null ? `${gustFactor.toFixed(2)}×` : '—'}
            </div>
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              {activePoints.length} plotted points
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const PressureDewPointChart: React.FC<{
  points: HistoryPoint[];
  title?: string;
  isLoading?: boolean;
}> = ({ points, title = 'Sea-Level Pressure & Dew Point', isLoading = false }) => {
  const valid = points.filter(
    (p) =>
      p.pressureInHg != null &&
      Number.isFinite(p.pressureInHg) &&
      p.pressureInHg >= 27.20 &&
      p.pressureInHg <= 31.20
  );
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
          {isLoading
            ? 'Backfilling barometric pressure & dew point from Tempest REST API...'
            : 'Connect your Tempest station to load Sea-Level Pressure & Dew Point history.'}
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
  isLoading?: boolean;
}> = ({ points, rainCalibrationTrim, isLoading = false }) => {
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
          {isLoading
            ? 'Backfilling precipitation observations from Tempest REST API...'
            : 'No precipitation intervals in this window.'}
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
  isExpanded?: boolean;
}> = ({ strikes, alertDistanceMi, closestStrikeMi, isExpanded = false }) => {
  const glowId = useId();
  const size = isExpanded ? 400 : 220;
  const cx = size / 2;
  const cy = size / 2;
  const maxMi = 40;
  const maxR = isExpanded ? 172 : 92;
  const rings = isExpanded ? [5, 10, 15, 25, 40] : [10, 20, 30, 40];
  const alertR = (Math.min(maxMi, alertDistanceMi) / maxMi) * maxR;

  // Compute radial density bands for glowing pulse density rings in expanded inspection mode
  const densityBands = isExpanded
    ? [
        { innerMi: 0, outerMi: 5 },
        { innerMi: 5, outerMi: 10 },
        { innerMi: 10, outerMi: 15 },
        { innerMi: 15, outerMi: 25 },
        { innerMi: 25, outerMi: 40 },
      ].map((band) => {
        const count = strikes.filter(
          (s) => s.distanceMi > band.innerMi && s.distanceMi <= band.outerMi
        ).length;
        const innerR = (band.innerMi / maxMi) * maxR;
        const outerR = (band.outerMi / maxMi) * maxR;
        return {
          ...band,
          count,
          midR: (innerR + outerR) / 2,
          thickness: Math.max(4, outerR - innerR),
          isAlertZone: band.outerMi <= alertDistanceMi + 1,
        };
      })
    : [];
  const maxBandCount = Math.max(1, ...densityBands.map((b) => b.count));

  const plottedStrikes = strikes.slice(isExpanded ? -40 : -15);

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className={`w-full h-auto transition-all duration-300 ${
          isExpanded ? 'max-w-[400px]' : 'max-w-[220px]'
        }`}
      >
        <defs>
          <filter id={glowId} x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation={isExpanded ? '4.5' : '2.5'} result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Subtle radar background disc & N/E/S/W crosshairs when expanded */}
        {isExpanded && (
          <g>
            <circle
              cx={cx}
              cy={cy}
              r={maxR}
              className="fill-slate-100/55 dark:fill-slate-900/60"
            />
            <line
              x1={cx - maxR}
              y1={cy}
              x2={cx + maxR}
              y2={cy}
              className="stroke-slate-200/80 dark:stroke-slate-800/80"
              strokeWidth="1"
            />
            <line
              x1={cx}
              y1={cy - maxR}
              x2={cx}
              y2={cy + maxR}
              className="stroke-slate-200/80 dark:stroke-slate-800/80"
              strokeWidth="1"
            />
            <text
              x={cx}
              y={cy - maxR - 7}
              textAnchor="middle"
              className="fill-slate-400 font-mono text-[10px] font-bold"
            >
              N
            </text>
            <text
              x={cx + maxR + 10}
              y={cy + 3.5}
              textAnchor="middle"
              className="fill-slate-400 font-mono text-[10px] font-bold"
            >
              E
            </text>
            <text
              x={cx}
              y={cy + maxR + 14}
              textAnchor="middle"
              className="fill-slate-400 font-mono text-[10px] font-bold"
            >
              S
            </text>
            <text
              x={cx - maxR - 10}
              y={cy + 3.5}
              textAnchor="middle"
              className="fill-slate-400 font-mono text-[10px] font-bold"
            >
              W
            </text>
          </g>
        )}

        {/* Glowing pulse density bands in expanded mode */}
        {isExpanded &&
          densityBands
            .filter((b) => b.count > 0)
            .map((band) => {
              const intensity = 0.16 + 0.34 * (band.count / maxBandCount);
              const color = band.isAlertZone ? '#EF4444' : '#F59E0B';
              return (
                <circle
                  key={`density_${band.outerMi}`}
                  cx={cx}
                  cy={cy}
                  r={band.midR}
                  fill="none"
                  stroke={color}
                  strokeWidth={band.thickness * 0.72}
                  strokeOpacity={intensity}
                  filter={`url(#${glowId})`}
                />
              );
            })}

        {/* Concentric distance rings */}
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
                strokeWidth={isExpanded ? '1.1' : '1'}
              />
              <text
                x={cx + 4}
                y={cy - r + (isExpanded ? 12 : 10)}
                className={`fill-slate-500 dark:fill-slate-400 font-mono ${
                  isExpanded ? 'text-[10px] font-semibold' : 'text-[8.5px]'
                }`}
              >
                {mi} mi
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
          fillOpacity={isExpanded ? '0.09' : '0.08'}
          stroke="#EF4444"
          strokeWidth={isExpanded ? '1.8' : '1.4'}
          strokeDasharray="5 3.5"
        />
        {isExpanded && (
          <text
            x={cx - 4}
            y={cy + alertR - 5}
            textAnchor="end"
            className="fill-rose-500 font-mono text-[9.5px] font-bold"
          >
            Alert {alertDistanceMi.toFixed(0)} mi
          </text>
        )}

        {/* Closest strike distance ring + animated glowing pulse */}
        {closestStrikeMi != null && closestStrikeMi <= maxMi && (
          <g>
            <circle
              cx={cx}
              cy={cy}
              r={(closestStrikeMi / maxMi) * maxR}
              fill="none"
              stroke={closestStrikeMi <= alertDistanceMi ? '#EF4444' : '#F59E0B'}
              strokeWidth={isExpanded ? '2.2' : '2'}
              filter={isExpanded ? `url(#${glowId})` : undefined}
            />
            {isExpanded && (
              <circle
                cx={cx}
                cy={cy}
                r={(closestStrikeMi / maxMi) * maxR}
                fill="none"
                stroke={closestStrikeMi <= alertDistanceMi ? '#EF4444' : '#F59E0B'}
                strokeWidth="2"
                strokeOpacity="0.55"
              >
                <animate
                  attributeName="r"
                  from={String(Math.max(4, (closestStrikeMi / maxMi) * maxR - 4))}
                  to={String(Math.min(maxR, (closestStrikeMi / maxMi) * maxR + 12))}
                  dur="2.4s"
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="stroke-opacity"
                  from="0.65"
                  to="0"
                  dur="2.4s"
                  repeatCount="indefinite"
                />
              </circle>
            )}
          </g>
        )}

        {/* Strike markers distributed around distance ring */}
        {plottedStrikes.map((s, idx) => {
          const r = (Math.min(maxMi, s.distanceMi) / maxMi) * maxR;
          const angle = ((idx * 137.5) * Math.PI) / 180;
          const x = cx + r * Math.cos(angle);
          const y = cy + r * Math.sin(angle);
          const insideAlert = s.distanceMi <= alertDistanceMi;
          const isMostRecent = idx === plottedStrikes.length - 1;
          const dotR = isExpanded
            ? insideAlert
              ? isMostRecent
                ? 6
                : 5
              : isMostRecent
              ? 4.8
              : 3.8
            : insideAlert
            ? 4.5
            : 3.2;

          return (
            <g key={`${s.timestampMs}_${idx}`}>
              {isExpanded && (
                <circle
                  cx={x}
                  cy={y}
                  r={dotR + 3.5}
                  fill={insideAlert ? '#EF4444' : '#F59E0B'}
                  fillOpacity={isMostRecent ? '0.32' : '0.16'}
                />
              )}
              <circle
                cx={x}
                cy={y}
                r={dotR}
                fill={insideAlert ? '#EF4444' : '#F59E0B'}
                fillOpacity={isMostRecent ? '1' : '0.88'}
                className={isExpanded ? 'stroke-white dark:stroke-[#0B0F17]' : undefined}
                strokeWidth={isExpanded ? '1.1' : undefined}
              />
            </g>
          );
        })}

        {/* Station center dot */}
        <circle
          cx={cx}
          cy={cy}
          r={isExpanded ? '5' : '4'}
          fill="#0EA5E9"
          className="stroke-white dark:stroke-[#111827]"
          strokeWidth="1.5"
        />
      </svg>

      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400 mt-1.5">
        <span>Alert Radius: {alertDistanceMi.toFixed(0)} mi</span>
        {isExpanded && (
          <>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" /> Inside Alert
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> Outer Range
            </span>
          </>
        )}
      </div>
    </div>
  );
};
