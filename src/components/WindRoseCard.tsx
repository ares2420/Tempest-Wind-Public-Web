import React, { useMemo } from 'react';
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

const SECTORS_16 = [
  'N', 'NNE', 'NE', 'ENE',
  'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW',
  'W', 'WNW', 'NW', 'NNW',
];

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
  const analysis = useMemo(() => {
    const bins = Array.from({ length: 16 }, () => ({
      count: 0,
      sumSpeed: 0,
      maxSpeed: 0,
      lowCount: 0,
      medCount: 0,
      highCount: 0,
    }));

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

    return {
      bins,
      maxBinCount,
      dominantSector: totalNonCalm > 0 ? SECTORS_16[dominantIdx] : '—',
      dominantPct: totalNonCalm > 0 ? Math.round((bins[dominantIdx].count / points.length) * 100) : 0,
      calmPct: points.length > 0 ? Math.round((calmCount / points.length) * 100) : 0,
      peakSpeedMph,
      peakDirDeg,
      sampleCount: points.length,
    };
  }, [points, metric]);

  const size = 240;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 90;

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

  return (
    <div className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{windowSubtitle}</p>
        </div>
        {headerTrailingContent}
      </div>

      <div className="mt-4 flex flex-col sm:flex-row items-center gap-5">
        <div className="relative w-[220px] shrink-0">
          <svg viewBox={`0 0 ${size} ${size}`} className="w-full h-auto">
            {[0.33, 0.66, 1].map((f) => (
              <circle
                key={f}
                cx={cx}
                cy={cy}
                r={maxR * f}
                fill="none"
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeWidth="1"
                strokeDasharray={f < 1 ? '3 3' : undefined}
              />
            ))}

            {[0, 45, 90, 135].map((deg) => {
              const rad = ((deg - 90) * Math.PI) / 180;
              return (
                <line
                  key={deg}
                  x1={cx - maxR * Math.cos(rad)}
                  y1={cy - maxR * Math.sin(rad)}
                  x2={cx + maxR * Math.cos(rad)}
                  y2={cy + maxR * Math.sin(rad)}
                  className="stroke-slate-200/80 dark:stroke-slate-800/80"
                  strokeWidth="1"
                />
              );
            })}

            {/* Directional Petals */}
            {analysis.bins.map((bin, idx) => {
              if (bin.count === 0) return null;
              const totalR = (bin.count / analysis.maxBinCount) * maxR;
              const lowR = (bin.lowCount / bin.count) * totalR;
              const medR = ((bin.lowCount + bin.medCount) / bin.count) * totalR;
              return (
                <g key={idx}>
                  {bin.highCount > 0 && (
                    <path d={wedgePath(idx, totalR)} fill="#F59E0B" fillOpacity="0.85" />
                  )}
                  {bin.medCount > 0 && (
                    <path d={wedgePath(idx, medR)} fill="#0EA5E9" fillOpacity="0.82" />
                  )}
                  {bin.lowCount > 0 && (
                    <path d={wedgePath(idx, lowR)} fill="#10B981" fillOpacity="0.72" />
                  )}
                </g>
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
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx}
                  y2={cy - maxR + 4}
                  stroke="#EF4444"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <circle cx={cx} cy={cy - maxR + 4} r="3.5" fill="#EF4444" />
              </g>
            )}

            <circle cx={cx} cy={cy} r="3" className="fill-slate-900 dark:fill-slate-100" />

            {[
              { label: 'N', x: cx, y: 14 },
              { label: 'E', x: size - 13, y: cy + 4 },
              { label: 'S', x: cx, y: size - 8 },
              { label: 'W', x: 13, y: cy + 4 },
            ].map((c) => (
              <text
                key={c.label}
                x={c.x}
                y={c.y}
                textAnchor="middle"
                className={
                  c.label === 'N'
                    ? 'fill-rose-500 font-bold text-[11px]'
                    : 'fill-slate-500 dark:fill-slate-400 font-semibold text-[10px]'
                }
              >
                {c.label}
              </text>
            ))}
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
                  ? `${convertWindFromMph(analysis.peakSpeedMph, unit).toFixed(1)} ${windUnitLabel(unit)}`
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

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/80" />
              &lt;8 mph
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-500/85" />
              8–18 mph
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500/85" />
              18+ mph
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
