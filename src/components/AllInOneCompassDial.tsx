import React, { useEffect, useRef, useState } from 'react';
import { WindUnit } from '../engine/types';
import { convertWindFromMph, degreesToCardinal, windUnitLabel } from '../engine/units';

interface AllInOneCompassDialProps {
  windSpeedMph: number;
  gustMph: number;
  thresholdMph: number;
  windDirectionDeg: number;
  unit: WindUnit;
  beaufortText: string;
  compassArrowColor: string;
  is10mSubtitleAccent: boolean;
  isLiveData: boolean;
}

export const AllInOneCompassDial: React.FC<AllInOneCompassDialProps> = ({
  windSpeedMph,
  gustMph,
  thresholdMph,
  windDirectionDeg,
  unit,
  beaufortText,
  compassArrowColor,
  is10mSubtitleAccent,
  isLiveData,
}) => {
  // Shortest-path continuous rotation angle so crossing 359 -> 1 never spins backward
  const prevRawDegRef = useRef<number>(windDirectionDeg);
  const [continuousDeg, setContinuousDeg] = useState<number>(windDirectionDeg);

  useEffect(() => {
    const prev = prevRawDegRef.current;
    const diff = ((((windDirectionDeg - prev) % 360) + 540) % 360) - 180;
    prevRawDegRef.current = windDirectionDeg;
    setContinuousDeg((curr) => curr + diff);
  }, [windDirectionDeg]);

  const size = 286;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 128;
  const trackR = 114;
  const innerR = 92;

  const displaySpeed = convertWindFromMph(windSpeedMph, unit);
  const scaleMaxMph = Math.max(40, thresholdMph * 1.4, gustMph * 1.15);
  const speedFrac = Math.min(1, Math.max(0, windSpeedMph / scaleMaxMph));
  const gustFrac = Math.min(1, Math.max(0, gustMph / scaleMaxMph));

  const circumference = 2 * Math.PI * trackR;
  const speedDash = circumference * speedFrac;
  const gustDash = circumference * gustFrac;

  const speedColor =
    gustMph >= thresholdMph
      ? '#EF4444'
      : windSpeedMph >= thresholdMph * 0.75
      ? '#F59E0B'
      : is10mSubtitleAccent
      ? '#38BDF8'
      : '#10B981';

  const cardinal = degreesToCardinal(windDirectionDeg);
  const normDeg = ((Math.round(windDirectionDeg) % 360) + 360) % 360;

  const ticks = Array.from({ length: 72 }, (_, i) => {
    const deg = i * 5;
    const isMajor = deg % 30 === 0;
    const isCardinal = deg % 90 === 0;
    const rad = ((deg - 90) * Math.PI) / 180;
    const r1 = outerR;
    const r2 = isCardinal ? outerR - 11 : isMajor ? outerR - 8 : outerR - 4;
    return {
      deg,
      isMajor,
      isCardinal,
      x1: cx + r1 * Math.cos(rad),
      y1: cy + r1 * Math.sin(rad),
      x2: cx + r2 * Math.cos(rad),
      y2: cy + r2 * Math.sin(rad),
    };
  });

  const compassLabels = [
    { label: 'N', deg: 0, primary: true },
    { label: 'NE', deg: 45, primary: false },
    { label: 'E', deg: 90, primary: true },
    { label: 'SE', deg: 135, primary: false },
    { label: 'S', deg: 180, primary: true },
    { label: 'SW', deg: 225, primary: false },
    { label: 'W', deg: 270, primary: true },
    { label: 'NW', deg: 315, primary: false },
  ];

  return (
    <div className="relative flex flex-col items-center justify-center w-full max-w-[300px] mx-auto select-none">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full h-auto max-w-[286px] overflow-visible"
        role="img"
        aria-label={`Wind compass showing ${displaySpeed.toFixed(1)} ${windUnitLabel(unit)} from ${cardinal} (${normDeg} degrees)`}
      >
        <defs>
          <radialGradient id="dialInnerGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={compassArrowColor} stopOpacity="0.10" />
            <stop offset="100%" stopColor={compassArrowColor} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Subtle inner center fill */}
        <circle cx={cx} cy={cy} r={innerR} fill="url(#dialInnerGlow)" />
        <circle
          cx={cx}
          cy={cy}
          r={innerR}
          className="fill-[#F8FAFC]/80 dark:fill-[#0B0F17]/80 stroke-[#DCE3EE] dark:stroke-[#1E293B]"
          strokeWidth="1"
        />

        {/* Perimeter Gauge Track */}
        <circle
          cx={cx}
          cy={cy}
          r={trackR}
          fill="none"
          className="stroke-[#E2E8F0] dark:stroke-[#1E293B]"
          strokeWidth="6"
        />

        {/* Gust Peak Arc */}
        {gustMph > 0.1 && (
          <circle
            cx={cx}
            cy={cy}
            r={trackR}
            fill="none"
            stroke="#F59E0B"
            strokeOpacity="0.38"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${gustDash} ${circumference}`}
            transform={`rotate(-90 ${cx} ${cy})`}
            style={{ transition: 'stroke-dasharray 300ms ease-out' }}
          />
        )}

        {/* Sustained / Live Wind Speed Arc */}
        {windSpeedMph > 0.1 && (
          <circle
            cx={cx}
            cy={cy}
            r={trackR}
            fill="none"
            stroke={speedColor}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${speedDash} ${circumference}`}
            transform={`rotate(-90 ${cx} ${cy})`}
            style={{ transition: 'stroke-dasharray 300ms ease-out, stroke 250ms ease' }}
          />
        )}

        {/* 72-step Compass Bezel Ticks */}
        {ticks.map((t) => (
          <line
            key={t.deg}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            className={
              t.deg === 0
                ? 'stroke-rose-500'
                : t.isCardinal
                ? 'stroke-slate-500 dark:stroke-slate-300'
                : t.isMajor
                ? 'stroke-slate-400 dark:stroke-slate-500'
                : 'stroke-slate-300 dark:stroke-slate-700'
            }
            strokeWidth={t.isCardinal ? 2 : t.isMajor ? 1.4 : 0.9}
            strokeLinecap="round"
          />
        ))}

        {/* Cardinal & Intercardinal Labels */}
        {compassLabels.map((item) => {
          const rad = ((item.deg - 90) * Math.PI) / 180;
          const rLabel = innerR + 10.5;
          const lx = cx + rLabel * Math.cos(rad);
          const ly = cy + rLabel * Math.sin(rad);
          return (
            <text
              key={item.label}
              x={lx}
              y={ly}
              textAnchor="middle"
              dominantBaseline="central"
              className={
                item.label === 'N'
                  ? 'fill-rose-500 font-bold text-[11px]'
                  : item.primary
                  ? 'fill-slate-700 dark:fill-slate-200 font-bold text-[10.5px]'
                  : 'fill-slate-400 dark:fill-slate-500 font-semibold text-[8.5px]'
              }
            >
              {item.label}
            </text>
          );
        })}

        {/* Animated Wind Direction Pointer (pointing inward from wind origin on outer track) */}
        <g
          style={{
            transform: `rotate(${continuousDeg}deg)`,
            transformOrigin: `${cx}px ${cy}px`,
            transition: 'transform 420ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          {/* Outer Wind Origin Pointer Triangle */}
          <polygon
            points={`${cx},${cy - outerR - 5} ${cx - 8},${cy - outerR + 11} ${cx},${cy - outerR + 7} ${cx + 8},${cy - outerR + 11}`}
            fill={compassArrowColor}
            opacity={isLiveData ? 1 : 0.45}
          />
          {/* Subtle Tail Marker on Opposite Bearing */}
          <circle
            cx={cx}
            cy={cy + trackR}
            r="3"
            fill={compassArrowColor}
            opacity={isLiveData ? 0.55 : 0.2}
          />
        </g>

        {/* Central Telemetry Stack */}
        <text
          x={cx}
          y={cy - 34}
          textAnchor="middle"
          className="fill-slate-500 dark:fill-slate-400 font-mono text-[11px] font-semibold tracking-wider"
        >
          {isLiveData ? `${cardinal} · ${normDeg}°` : 'AWAITING STREAM'}
        </text>

        <text
          x={cx}
          y={cy + 8}
          textAnchor="middle"
          className="fill-slate-900 dark:fill-slate-50 font-mono font-bold text-[44px]"
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {isLiveData ? displaySpeed.toFixed(1) : '--'}
        </text>

        <text
          x={cx}
          y={cy + 30}
          textAnchor="middle"
          className="fill-slate-500 dark:fill-slate-400 font-mono text-[12px] font-semibold uppercase tracking-widest"
        >
          {windUnitLabel(unit)}
        </text>

        <text
          x={cx}
          y={cy + 52}
          textAnchor="middle"
          className={
            is10mSubtitleAccent
              ? 'fill-sky-600 dark:fill-sky-400 text-[10.5px] font-semibold'
              : 'fill-slate-600 dark:fill-slate-300 text-[10.5px] font-medium'
          }
        >
          {isLiveData ? beaufortText : 'Configure PAT in Settings'}
        </text>
      </svg>
    </div>
  );
};
