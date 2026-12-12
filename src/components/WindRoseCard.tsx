import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  HistoryPoint,
  LiveWindTick,
  WindRoseMetric,
  WindUnit,
} from '../engine/types';
import { convertWindFromMph, degreesToCardinal, windUnitLabel } from '../engine/units';

interface WindRoseCardProps {
  points: HistoryPoint[];
  unit: WindUnit;
  title: string;
  windowSubtitle: string;
  metric?: WindRoseMetric;
  isLoading?: boolean;
  liveTick?: LiveWindTick;
  headerTrailingContent?: React.ReactNode;
}

type WindRoseViewMode = 'heatmap' | 'wedges';

const SECTORS_16 = [
  'N', 'NNE', 'NE', 'ENE',
  'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW',
  'W', 'WNW', 'NW', 'NNW',
];

const ANG_BINS = 72; // 5° angular resolution
const RAD_BINS = 36; // Radial speed resolution

interface ColorStop {
  mph: number;
  rgb: [number, number, number];
}

// Smooth glowing thermal stops:
// <8 mph: emerald -> cyan
// 8-18 mph: bright sky blue -> electric blue
// 18+ mph: amber -> glowing orange -> red-orange
const THERMAL_STOPS: ColorStop[] = [
  { mph: 0, rgb: [16, 185, 129] },    // Emerald #10B981
  { mph: 4.5, rgb: [6, 182, 212] },   // Luminous Cyan #06B6D4
  { mph: 7.6, rgb: [14, 165, 233] },  // Bright Sky #0EA5E9
  { mph: 12.5, rgb: [37, 99, 235] },  // Electric Blue #2563EB
  { mph: 17.0, rgb: [59, 130, 246] }, // Bright Blue #3B82F6
  { mph: 18.2, rgb: [245, 158, 11] }, // Vivid Amber #F59E0B
  { mph: 22.5, rgb: [249, 115, 22] }, // Glowing Orange #F97316
  { mph: 28.0, rgb: [239, 68, 68] },  // Radiant Red-Orange #EF4444
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sampleThermalColor(speedMph: number, intensity: number): [number, number, number] {
  const clampedSpd = Math.max(0, speedMph);
  let r = THERMAL_STOPS[THERMAL_STOPS.length - 1].rgb[0];
  let g = THERMAL_STOPS[THERMAL_STOPS.length - 1].rgb[1];
  let b = THERMAL_STOPS[THERMAL_STOPS.length - 1].rgb[2];

  for (let i = 0; i < THERMAL_STOPS.length - 1; i++) {
    const curr = THERMAL_STOPS[i];
    const next = THERMAL_STOPS[i + 1];
    if (clampedSpd <= next.mph) {
      const t = clamp((clampedSpd - curr.mph) / (next.mph - curr.mph), 0, 1);
      r = lerp(curr.rgb[0], next.rgb[0], t);
      g = lerp(curr.rgb[1], next.rgb[1], t);
      b = lerp(curr.rgb[2], next.rgb[2], t);
      break;
    }
  }

  // Hot-core thermal luminance boost for dense wind corridors
  if (intensity > 0.62) {
    const core = smoothstep(0.62, 1.0, intensity) * 0.34;
    const highlight: [number, number, number] =
      clampedSpd < 8
        ? [209, 250, 229] // luminous mint/cyan core
        : clampedSpd < 18
        ? [219, 234, 254] // luminous ice-blue core
        : [254, 240, 138]; // luminous solar-amber core
    r = lerp(r, highlight[0], core);
    g = lerp(g, highlight[1], core);
    b = lerp(b, highlight[2], core);
  }

  return [Math.round(r), Math.round(g), Math.round(b)];
}

function computePolarHeatGrid(
  samples: Array<{ dirDeg: number; spdMph: number }>,
  scaleMaxMph: number,
  calmOnly: boolean
): { grid: Float32Array; maxVal: number } {
  const raw = new Float32Array(ANG_BINS * RAD_BINS);

  if (calmOnly) {
    // Gentle calm core glow at center when all recorded samples are < 0.8 mph
    for (let a = 0; a < ANG_BINS; a++) {
      raw[a * RAD_BINS + 0] = 1.0;
      raw[a * RAD_BINS + 1] = 0.65;
    }
  } else {
    for (const s of samples) {
      const normDir = ((s.dirDeg % 360) + 360) % 360;
      const aPos = (normDir / 360) * ANG_BINS;
      const rPos = clamp(s.spdMph / scaleMaxMph, 0.02, 0.96) * (RAD_BINS - 1);

      const a0 = Math.floor(aPos) % ANG_BINS;
      const a1 = (a0 + 1) % ANG_BINS;
      const af = aPos - Math.floor(aPos);

      const r0 = Math.min(RAD_BINS - 1, Math.floor(rPos));
      const r1 = Math.min(RAD_BINS - 1, r0 + 1);
      const rf = rPos - r0;

      // Subtle speed-energy weight so gust corridors remain vividly readable
      const weight = 1.0 + 0.4 * (s.spdMph / scaleMaxMph);
      raw[a0 * RAD_BINS + r0] += weight * (1 - af) * (1 - rf);
      raw[a1 * RAD_BINS + r0] += weight * af * (1 - rf);
      raw[a0 * RAD_BINS + r1] += weight * (1 - af) * rf;
      raw[a1 * RAD_BINS + r1] += weight * af * rf;
    }
  }

  // Pass 1: Circular Gaussian blur across compass angles
  const angSigma = 2.5;
  const angRadius = 7;
  const angKernel: number[] = [];
  for (let k = -angRadius; k <= angRadius; k++) {
    angKernel.push(Math.exp(-(k * k) / (2 * angSigma * angSigma)));
  }

  const temp = new Float32Array(ANG_BINS * RAD_BINS);
  for (let a = 0; a < ANG_BINS; a++) {
    for (let r = 0; r < RAD_BINS; r++) {
      let acc = 0;
      for (let k = -angRadius; k <= angRadius; k++) {
        const na = (a + k + ANG_BINS) % ANG_BINS;
        acc += raw[na * RAD_BINS + r] * angKernel[k + angRadius];
      }
      temp[a * RAD_BINS + r] = acc;
    }
  }

  // Pass 2: Radial Gaussian blur across speed rings
  const radSigma = 2.2;
  const radRadius = 6;
  const radKernel: number[] = [];
  for (let k = -radRadius; k <= radRadius; k++) {
    radKernel.push(Math.exp(-(k * k) / (2 * radSigma * radSigma)));
  }

  const smooth = new Float32Array(ANG_BINS * RAD_BINS);
  let maxVal = 0;
  for (let a = 0; a < ANG_BINS; a++) {
    for (let r = 0; r < RAD_BINS; r++) {
      let acc = 0;
      for (let k = -radRadius; k <= radRadius; k++) {
        const nr = r + k;
        if (nr >= 0 && nr < RAD_BINS) {
          acc += temp[a * RAD_BINS + nr] * radKernel[k + radRadius];
        }
      }
      smooth[a * RAD_BINS + r] = acc;
      if (acc > maxVal) maxVal = acc;
    }
  }

  return { grid: smooth, maxVal };
}

function chooseScaleMaxMph(peakMph: number): number {
  if (peakMph <= 10) return 12;
  if (peakMph <= 18) return 18;
  if (peakMph <= 24) return 24;
  return Math.ceil(peakMph / 6) * 6;
}

export const WindRoseCard: React.FC<WindRoseCardProps> = ({
  points,
  unit,
  title,
  windowSubtitle,
  metric = WindRoseMetric.SUSTAINED,
  isLoading = false,
  liveTick,
  headerTrailingContent,
}) => {
  const [viewMode, setViewMode] = useState<WindRoseViewMode>('heatmap');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const analysis = useMemo(() => {
    const bins = Array.from({ length: 16 }, () => ({
      count: 0,
      sumSpeed: 0,
      maxSpeed: 0,
      lowCount: 0,
      medCount: 0,
      highCount: 0,
    }));

    const nonCalmSamples: Array<{ dirDeg: number; spdMph: number }> = [];
    let calmCount = 0;
    let peakSpeedMph = 0;
    let peakDirDeg = 0;

    for (const pt of points) {
      const spd = metric === WindRoseMetric.GUST ? pt.gustMph : pt.avgMph;
      if (spd > peakSpeedMph) {
        peakSpeedMph = spd;
        peakDirDeg = pt.directionDeg;
      }
      if (spd < 0.8) {
        calmCount++;
        continue;
      }
      nonCalmSamples.push({ dirDeg: pt.directionDeg, spdMph: spd });
      const norm = ((pt.directionDeg % 360) + 360) % 360;
      const idx = Math.round(norm / 22.5) % 16;
      const bin = bins[idx];
      bin.count++;
      bin.sumSpeed += spd;
      if (spd > bin.maxSpeed) bin.maxSpeed = spd;
      if (spd < 8) bin.lowCount++;
      else if (spd < 18) bin.medCount++;
      else bin.highCount++;
    }

    const totalNonCalm = points.length - calmCount;
    let maxBinCount = 1;
    let dominantIdx = 0;
    bins.forEach((b, i) => {
      if (b.count > maxBinCount) maxBinCount = b.count;
      if (b.count > bins[dominantIdx].count) dominantIdx = i;
    });

    const referencePeakMph = Math.max(
      peakSpeedMph,
      liveTick && liveTick.lastUpdatedMs > 0 ? liveTick.speedMph : 0
    );
    const scaleMaxMph = chooseScaleMaxMph(referencePeakMph);
    const calmOnly = points.length > 0 && totalNonCalm === 0;
    const heatField =
      points.length > 0
        ? computePolarHeatGrid(nonCalmSamples, scaleMaxMph, calmOnly)
        : null;

    return {
      bins,
      maxBinCount,
      maxBinPct: points.length > 0 ? Math.round((maxBinCount / points.length) * 100) : 0,
      dominantSector: totalNonCalm > 0 ? SECTORS_16[dominantIdx] : '—',
      dominantPct: totalNonCalm > 0 ? Math.round((bins[dominantIdx].count / points.length) * 100) : 0,
      calmPct: points.length > 0 ? Math.round((calmCount / points.length) * 100) : 0,
      peakSpeedMph,
      peakDirDeg,
      sampleCount: points.length,
      scaleMaxMph,
      heatField,
    };
  }, [points, metric, liveTick?.speedMph, liveTick?.lastUpdatedMs]);

  const size = 260;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 96;

  // Render smooth polar directional heat map onto aligned canvas
  useEffect(() => {
    if (viewMode !== 'heatmap') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderSize = Math.round(size * dpr);
    if (canvas.width !== renderSize || canvas.height !== renderSize) {
      canvas.width = renderSize;
      canvas.height = renderSize;
    }

    ctx.clearRect(0, 0, renderSize, renderSize);

    const heatField = analysis.heatField;
    if (!heatField || heatField.maxVal <= 0) return;

    // Compute smooth pixel buffer at SVG coordinate resolution (260x260) then draw bilinearly at DPR
    const offscreen = document.createElement('canvas');
    offscreen.width = size;
    offscreen.height = size;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) return;

    const imgData = offCtx.createImageData(size, size);
    const data = imgData.data;
    const { grid, maxVal } = heatField;
    const scaleMaxMph = analysis.scaleMaxMph;

    for (let y = 0; y < size; y++) {
      const dy = y - cy;
      for (let x = 0; x < size; x++) {
        const dx = x - cx;
        const dist = Math.hypot(dx, dy);
        if (dist > maxR) continue;

        const radFrac = dist / maxR;
        const angleRad = Math.atan2(dx, -dy);
        const angleDeg = ((angleRad * 180) / Math.PI + 360) % 360;

        // Bilinear lookup into smoothed polar grid
        const aPos = (angleDeg / 360) * ANG_BINS;
        const rPos = radFrac * (RAD_BINS - 1);

        const a0 = Math.floor(aPos) % ANG_BINS;
        const a1 = (a0 + 1) % ANG_BINS;
        const af = aPos - Math.floor(aPos);

        const r0 = Math.min(RAD_BINS - 1, Math.floor(rPos));
        const r1 = Math.min(RAD_BINS - 1, r0 + 1);
        const rf = rPos - r0;

        const v00 = grid[a0 * RAD_BINS + r0];
        const v10 = grid[a1 * RAD_BINS + r0];
        const v01 = grid[a0 * RAD_BINS + r1];
        const v11 = grid[a1 * RAD_BINS + r1];

        const density =
          (v00 * (1 - af) + v10 * af) * (1 - rf) +
          (v01 * (1 - af) + v11 * af) * rf;

        const norm = clamp(density / maxVal, 0, 1);
        if (norm < 0.015) continue;

        // Gamma curve lifts subtle wind corridors while preserving glowing peak cores
        const intensity = Math.pow(norm, 0.66);
        const speedMph = radFrac * scaleMaxMph;
        const [rCol, gCol, bCol] = sampleThermalColor(speedMph, intensity);

        // Soft edge feathering at the outer rim of the polar disc
        const edgeFade = 1 - smoothstep(0.95, 1.0, radFrac);
        const alpha = smoothstep(0.02, 0.94, intensity) * 0.92 * edgeFade;

        const idx = (y * size + x) * 4;
        data[idx] = rCol;
        data[idx + 1] = gCol;
        data[idx + 2] = bCol;
        data[idx + 3] = Math.round(alpha * 255);
      }
    }

    offCtx.putImageData(imgData, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Subtle outer thermal bloom pass + crisp main pass
    ctx.globalAlpha = 0.35;
    ctx.filter = 'blur(4px)';
    ctx.drawImage(offscreen, 0, 0, renderSize, renderSize);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    ctx.drawImage(offscreen, 0, 0, renderSize, renderSize);
    ctx.restore();
  }, [viewMode, analysis.heatField, analysis.scaleMaxMph, cx, cy, maxR, size]);

  const wedgePath = (idx: number, r: number) => {
    const centerDeg = idx * 22.5;
    const halfSpan = 8.5;
    const a1 = ((centerDeg - halfSpan - 90) * Math.PI) / 180;
    const a2 = ((centerDeg + halfSpan - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const x2 = cx + r * Math.cos(a2);
    const y2 = cy + r * Math.sin(a2);
    return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2} Z`;
  };

  const uLabel = windUnitLabel(unit);
  const ringFractions = [1 / 3, 2 / 3, 1];

  const ringLabels = useMemo(() => {
    if (viewMode === 'heatmap') {
      return ringFractions.map((f, idx) => {
        const ringMph = analysis.scaleMaxMph * f;
        const converted = convertWindFromMph(ringMph, unit);
        const rounded = Math.round(converted);
        return idx === 2 ? `${rounded} ${uLabel}` : `${rounded}`;
      });
    }
    if (analysis.sampleCount === 0 || analysis.maxBinPct === 0) {
      return ['', '', ''];
    }
    return ringFractions.map((f) => `${Math.max(1, Math.round(analysis.maxBinPct * f))}%`);
  }, [viewMode, analysis.scaleMaxMph, analysis.sampleCount, analysis.maxBinPct, unit, uLabel]);

  const lowThresh = Math.round(convertWindFromMph(8, unit));
  const highThresh = Math.round(convertWindFromMph(18, unit));

  const liveSpeedRadius =
    liveTick && liveTick.lastUpdatedMs > 0
      ? clamp(liveTick.speedMph / analysis.scaleMaxMph, 0.06, 0.98) * maxR
      : 0;

  return (
    <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{windowSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div
            role="tablist"
            aria-label="Wind rose visualization mode"
            className="inline-flex p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'heatmap'}
              onClick={() => setViewMode('heatmap')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'heatmap'
                  ? 'bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Heat Map
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'wedges'}
              onClick={() => setViewMode('wedges')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'wedges'
                  ? 'bg-slate-900 text-white dark:bg-sky-400 dark:text-slate-950'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Wedges
            </button>
          </div>

          {headerTrailingContent}
        </div>
      </div>

      <div className="mt-4 flex flex-col sm:flex-row items-center gap-5">
        <div className="relative w-[232px] aspect-square shrink-0">
          {/* Polar Disc Backdrop */}
          <svg
            viewBox={`0 0 ${size} ${size}`}
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <circle
              cx={cx}
              cy={cy}
              r={maxR}
              className={
                viewMode === 'heatmap'
                  ? 'fill-[#F8FAFC] dark:fill-[#090F1D]'
                  : 'fill-transparent'
              }
            />
          </svg>

          {/* Smooth Directional Heat Map Layer */}
          {viewMode === 'heatmap' && (
            <canvas
              ref={canvasRef}
              aria-label="Directional wind heat map"
              className="absolute inset-0 w-full h-full pointer-events-none"
            />
          )}

          {/* Crisp Polar Grid, Wedges, Radial Labels, Cardinals & Live Directional Needle */}
          <svg viewBox={`0 0 ${size} ${size}`} className="relative z-10 w-full h-full">
            {/* Concentric Polar Rings */}
            {ringFractions.map((f, idx) => (
              <circle
                key={idx}
                cx={cx}
                cy={cy}
                r={maxR * f}
                fill="none"
                className={
                  viewMode === 'heatmap'
                    ? 'stroke-slate-300/80 dark:stroke-slate-700/75'
                    : 'stroke-slate-200 dark:stroke-slate-800'
                }
                strokeWidth={f === 1 ? '1.15' : '0.9'}
                strokeDasharray={f < 1 ? '3 3' : undefined}
              />
            ))}

            {/* 8 Compass Spokes */}
            {[0, 45, 90, 135].map((deg) => {
              const rad = ((deg - 90) * Math.PI) / 180;
              return (
                <line
                  key={deg}
                  x1={cx - maxR * Math.cos(rad)}
                  y1={cy - maxR * Math.sin(rad)}
                  x2={cx + maxR * Math.cos(rad)}
                  y2={cy + maxR * Math.sin(rad)}
                  className={
                    viewMode === 'heatmap'
                      ? 'stroke-slate-300/65 dark:stroke-slate-700/60'
                      : 'stroke-slate-200/80 dark:stroke-slate-800/80'
                  }
                  strokeWidth="0.9"
                />
              );
            })}

            {/* Subtle 15° Rim Degree Ticks */}
            {Array.from({ length: 24 }, (_, i) => i * 15).map((deg) => {
              const rad = ((deg - 90) * Math.PI) / 180;
              const inner = deg % 45 === 0 ? maxR - 4 : maxR - 2.5;
              return (
                <line
                  key={deg}
                  x1={cx + inner * Math.cos(rad)}
                  y1={cy + inner * Math.sin(rad)}
                  x2={cx + maxR * Math.cos(rad)}
                  y2={cy + maxR * Math.sin(rad)}
                  className="stroke-slate-300 dark:stroke-slate-700"
                  strokeWidth={deg % 45 === 0 ? '1.1' : '0.75'}
                />
              );
            })}

            {/* Segmented Directional Wedge Bars (Wedges Mode) */}
            {viewMode === 'wedges' &&
              analysis.bins.map((bin, idx) => {
                if (bin.count === 0) return null;
                const totalR = (bin.count / analysis.maxBinCount) * maxR;
                const lowR = (bin.lowCount / bin.count) * totalR;
                const medR = ((bin.lowCount + bin.medCount) / bin.count) * totalR;
                return (
                  <g key={idx}>
                    {bin.highCount > 0 && (
                      <path d={wedgePath(idx, totalR)} fill="#F59E0B" fillOpacity="0.86" />
                    )}
                    {bin.medCount > 0 && (
                      <path d={wedgePath(idx, medR)} fill="#0EA5E9" fillOpacity="0.84" />
                    )}
                    {bin.lowCount > 0 && (
                      <path d={wedgePath(idx, lowR)} fill="#10B981" fillOpacity="0.74" />
                    )}
                  </g>
                );
              })}

            {/* Radial Speed / Frequency Ring Labels along NNE Axis */}
            {ringFractions.map((f, idx) => {
              const label = ringLabels[idx];
              if (!label) return null;
              const angleRad = ((24 - 90) * Math.PI) / 180;
              const lx = cx + maxR * f * Math.cos(angleRad);
              const ly = cy + maxR * f * Math.sin(angleRad);
              return (
                <text
                  key={`ring-label-${idx}`}
                  x={lx}
                  y={ly + 3}
                  textAnchor="middle"
                  paintOrder="stroke"
                  className="fill-slate-600 dark:fill-slate-300 stroke-white/90 dark:stroke-[#090F1D]/90 stroke-[3px] font-mono-tabular text-[8.5px] font-semibold"
                >
                  {label}
                </text>
              );
            })}

            {/* Live Wind Vector Overlay */}
            {liveTick && liveTick.lastUpdatedMs > 0 && (
              <g
                style={{
                  transform: `rotate(${liveTick.directionDeg}deg)`,
                  transformOrigin: `${cx}px ${cy}px`,
                  transition: 'transform 400ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
              >
                {/* Contrasting casing so live needle stays crisp over glowing amber/red gusts */}
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx}
                  y2={cy - maxR + 4}
                  className="stroke-white/80 dark:stroke-slate-950/80"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx}
                  y2={cy - maxR + 4}
                  stroke="#EF4444"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
                <circle
                  cx={cx}
                  cy={cy - maxR + 4}
                  r="3.8"
                  fill="#EF4444"
                  className="stroke-white dark:stroke-slate-950"
                  strokeWidth="1.2"
                />
                {viewMode === 'heatmap' && liveSpeedRadius > 8 && (
                  <circle
                    cx={cx}
                    cy={cy - liveSpeedRadius}
                    r="3.2"
                    fill="#FFFFFF"
                    stroke="#EF4444"
                    strokeWidth="1.8"
                  />
                )}
              </g>
            )}

            {/* Center Pivot */}
            <circle
              cx={cx}
              cy={cy}
              r="3.2"
              className="fill-slate-900 dark:fill-slate-100 stroke-white dark:stroke-[#090F1D]"
              strokeWidth="1.2"
            />

            {/* Cardinal & Intercardinal Compass Labels */}
            {[
              { label: 'N', deg: 0, major: true },
              { label: 'NE', deg: 45, major: false },
              { label: 'E', deg: 90, major: true },
              { label: 'SE', deg: 135, major: false },
              { label: 'S', deg: 180, major: true },
              { label: 'SW', deg: 225, major: false },
              { label: 'W', deg: 270, major: true },
              { label: 'NW', deg: 315, major: false },
            ].map((c) => {
              const rad = ((c.deg - 90) * Math.PI) / 180;
              const labelR = c.major ? maxR + 17 : maxR + 15;
              const x = cx + labelR * Math.cos(rad);
              const y = cy + labelR * Math.sin(rad) + 3.5;
              return (
                <text
                  key={c.label}
                  x={x}
                  y={y}
                  textAnchor="middle"
                  className={
                    c.label === 'N'
                      ? 'fill-rose-500 font-bold text-[11px]'
                      : c.major
                      ? 'fill-slate-600 dark:fill-slate-300 font-semibold text-[10.5px]'
                      : 'fill-slate-400 dark:fill-slate-500 font-medium text-[8.5px]'
                  }
                >
                  {c.label}
                </text>
              );
            })}
          </svg>
        </div>

        <div className="flex-1 w-full space-y-3">
          {isLoading ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">Loading wind distribution...</p>
          ) : analysis.sampleCount === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No directional observations recorded in this window yet.
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-2.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Dominant
              </div>
              <div className="text-base font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                {analysis.dominantSector}{' '}
                <span className="text-xs font-normal text-slate-500">({analysis.dominantPct}%)</span>
              </div>
            </div>

            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-2.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Peak {metric === WindRoseMetric.GUST ? 'Gust' : 'Wind'}
              </div>
              <div className="text-base font-mono-tabular font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                {analysis.sampleCount > 0
                  ? `${convertWindFromMph(analysis.peakSpeedMph, unit).toFixed(1)} ${uLabel}`
                  : '—'}
              </div>
            </div>

            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-2.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Calm Share
              </div>
              <div className="text-sm font-mono-tabular font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                {analysis.calmPct}%
              </div>
            </div>

            <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-2.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                Samples
              </div>
              <div className="text-sm font-mono-tabular font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                {analysis.sampleCount}
                {analysis.sampleCount > 0 ? ` · ${degreesToCardinal(analysis.peakDirDeg)}` : ''}
              </div>
            </div>
          </div>

          {/* Thermal Gradient / Speed Band Legend */}
          <div className="space-y-1.5 pt-1">
            {viewMode === 'heatmap' && (
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
                  Intensity
                </span>
                <div className="h-1.5 flex-1 rounded-full bg-gradient-to-r from-emerald-500 via-sky-500 via-55% to-red-500" />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-sm ${
                    viewMode === 'heatmap'
                      ? 'bg-gradient-to-br from-emerald-500 to-cyan-500'
                      : 'bg-emerald-500/80'
                  }`}
                />
                &lt;{lowThresh} {uLabel}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-sm ${
                    viewMode === 'heatmap'
                      ? 'bg-gradient-to-br from-sky-500 to-blue-600'
                      : 'bg-sky-500/85'
                  }`}
                />
                {lowThresh}–{highThresh} {uLabel}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2.5 h-2.5 rounded-sm ${
                    viewMode === 'heatmap'
                      ? 'bg-gradient-to-br from-amber-500 to-red-500'
                      : 'bg-amber-500/85'
                  }`}
                />
                {highThresh}+ {uLabel}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
