import React, { useState } from 'react';
import { Compass, RotateCcw } from 'lucide-react';
import {
  COMPASS_SECTORS_8,
  CompassSector8,
  LocalObstructionType,
  MacroTerrainType,
  ObstructionProximity,
  SECTOR_CENTER_DEG,
  SectorSiteCalibration,
  SiteCalibrationConfig,
} from '../engine/types';
import {
  DynamicWindExposurePhysics,
  getSectorCalibration,
  getSectorEffectiveMultiplier,
  LOCAL_OBSTRUCTION_META,
  MACRO_TERRAIN_META,
  MAX_SECTOR_MULTIPLIER,
  MIN_SECTOR_MULTIPLIER,
  OBSTRUCTION_PROXIMITY_META,
} from '../engine/calibration';

interface SiteCompassEditorProps {
  siteCalibration: SiteCalibrationConfig;
  onUpdateSector: (sector: CompassSector8, updated: SectorSiteCalibration) => void;
}

export const SiteCompassEditor: React.FC<SiteCompassEditorProps> = ({
  siteCalibration,
  onUpdateSector,
}) => {
  const [selectedSector, setSelectedSector] = useState<CompassSector8>(CompassSector8.N);
  const currentSec = getSectorCalibration(siteCalibration, selectedSector);
  const autoMult = DynamicWindExposurePhysics.computeSectorAutoMultiplier(
    currentSec,
    siteCalibration.sensorAglMeters
  );
  const effectiveMult = getSectorEffectiveMultiplier(currentSec, siteCalibration.sensorAglMeters);
  const z0 = DynamicWindExposurePhysics.effectiveRoughnessLengthM(currentSec);
  const gustTurb = DynamicWindExposurePhysics.computeSectorGustTurbulenceFactor(
    currentSec,
    siteCalibration.sensorAglMeters
  );

  const size = 280;
  const cx = size / 2;
  const cy = size / 2;
  const outerR = 122;
  const innerR = 40;

  const wedgePath = (centerDeg: number) => {
    const startRad = ((centerDeg - 22.5 - 90) * Math.PI) / 180;
    const endRad = ((centerDeg + 22.5 - 90) * Math.PI) / 180;
    const x1 = cx + outerR * Math.cos(startRad);
    const y1 = cy + outerR * Math.sin(startRad);
    const x2 = cx + outerR * Math.cos(endRad);
    const y2 = cy + outerR * Math.sin(endRad);
    const x3 = cx + innerR * Math.cos(endRad);
    const y3 = cy + innerR * Math.sin(endRad);
    const x4 = cx + innerR * Math.cos(startRad);
    const y4 = cy + innerR * Math.sin(startRad);
    return `M ${x1} ${y1} A ${outerR} ${outerR} 0 0 1 ${x2} ${y2} L ${x3} ${y3} A ${innerR} ${innerR} 0 0 0 ${x4} ${y4} Z`;
  };

  const multiplierFill = (mult: number, isSelected: boolean) => {
    if (isSelected) return 'fill-sky-500/35 dark:fill-sky-400/30';
    if (mult >= 1.35) return 'fill-rose-500/20 dark:fill-rose-500/22';
    if (mult >= 1.18) return 'fill-amber-500/20 dark:fill-amber-500/22';
    if (mult >= 1.05) return 'fill-sky-500/14 dark:fill-sky-500/18';
    return 'fill-emerald-500/12 dark:fill-emerald-500/15';
  };

  const patchSector = (partial: Partial<SectorSiteCalibration>) => {
    onUpdateSector(selectedSector, { ...currentSec, ...partial });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[290px_1fr] gap-6 items-start">
      {/* Interactive 8-Direction Radial Compass */}
      <div className="flex flex-col items-center">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className="w-full max-w-[276px] h-auto select-none"
          role="group"
          aria-label="8-Direction Site Compass"
        >
          {COMPASS_SECTORS_8.map((sector) => {
            const sec = getSectorCalibration(siteCalibration, sector);
            const mult = getSectorEffectiveMultiplier(sec, siteCalibration.sensorAglMeters);
            const isSelected = sector === selectedSector;
            const centerDeg = SECTOR_CENTER_DEG[sector];
            const labelRad = ((centerDeg - 90) * Math.PI) / 180;
            const labelR = (outerR + innerR) / 2 + 2;
            const lx = cx + labelR * Math.cos(labelRad);
            const ly = cy + labelR * Math.sin(labelRad);

            return (
              <g
                key={sector}
                onClick={() => setSelectedSector(sector)}
                className="cursor-pointer transition-opacity hover:opacity-95"
              >
                <path
                  d={wedgePath(centerDeg)}
                  className={`${multiplierFill(mult, isSelected)} ${
                    isSelected
                      ? 'stroke-sky-500 dark:stroke-sky-400'
                      : 'stroke-slate-300 dark:stroke-slate-700'
                  }`}
                  strokeWidth={isSelected ? 2.2 : 1}
                />
                <text
                  x={lx}
                  y={ly - 6}
                  textAnchor="middle"
                  className={
                    isSelected
                      ? 'fill-sky-700 dark:fill-sky-300 font-bold text-[12px]'
                      : 'fill-slate-800 dark:fill-slate-100 font-bold text-[11px]'
                  }
                >
                  {sector}
                </text>
                <text
                  x={lx}
                  y={ly + 8}
                  textAnchor="middle"
                  className="fill-slate-600 dark:fill-slate-300 font-mono text-[9.5px] font-semibold"
                >
                  {mult.toFixed(2)}×
                </text>
                {sec.gpsElevationDelta1KmM != null && (
                  <text
                    x={lx}
                    y={ly + 19}
                    textAnchor="middle"
                    className="fill-slate-400 dark:fill-slate-500 font-mono text-[8px]"
                  >
                    {sec.gpsElevationDelta1KmM >= 0 ? '+' : ''}
                    {Math.round(sec.gpsElevationDelta1KmM)}m
                  </text>
                )}
              </g>
            );
          })}

          <circle
            cx={cx}
            cy={cy}
            r={innerR - 4}
            className="fill-white dark:fill-[#0B0F17] stroke-slate-300 dark:stroke-slate-700"
            strokeWidth="1.2"
          />
          <text
            x={cx}
            y={cy - 4}
            textAnchor="middle"
            className="fill-slate-900 dark:fill-slate-100 font-bold text-[13px]"
          >
            {selectedSector}
          </text>
          <text
            x={cx}
            y={cy + 11}
            textAnchor="middle"
            className="fill-sky-600 dark:fill-sky-400 font-mono text-[10px] font-semibold"
          >
            {effectiveMult.toFixed(2)}×
          </text>
        </svg>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center mt-2">
          Click any compass sector wedge to configure terrain &amp; local obstructions
        </p>
      </div>

      {/* Selected Sector Controls */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E6ECF5] dark:border-[#1E293B]">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-sky-500" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {selectedSector} Sector ({SECTOR_CENTER_DEG[selectedSector]}° True)
            </h4>
          </div>
          <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400">
            z₀={z0 < 0.01 ? z0.toFixed(4) : z0.toFixed(2)}m · Gust Damp {gustTurb.toFixed(2)}
            {currentSec.gpsElevationDelta1KmM != null && (
              <>
                {' '}
                · GPS Δ1km {currentSec.gpsElevationDelta1KmM >= 0 ? '+' : ''}
                {currentSec.gpsElevationDelta1KmM}m /{' '}
                {currentSec.gpsElevationDelta3KmM != null ? (
                  <>
                    Δ3km {currentSec.gpsElevationDelta3KmM >= 0 ? '+' : ''}
                    {currentSec.gpsElevationDelta3KmM}m
                  </>
                ) : (
                  <>
                    Δ2km {(currentSec.gpsElevationDelta2KmM ?? 0) >= 0 ? '+' : ''}
                    {currentSec.gpsElevationDelta2KmM ?? 0}m
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Macro Terrain Selector */}
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
            Macro Terrain (1–3 km radius)
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            {Object.values(MacroTerrainType).map((type) => {
              const active = currentSec.macroTerrain === type;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => patchSector({ macroTerrain: type })}
                  className={`px-3 py-2 rounded-xl text-xs font-medium border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-500/12 border-sky-500 text-sky-700 dark:text-sky-300'
                      : 'bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  {MACRO_TERRAIN_META[type].shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* Local Obstruction Selector */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Local Micro-Obstruction (0–200 m radius)
            </label>
            {currentSec.osmObstructionSummary && (
              <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                OSM 200m: {currentSec.osmObstructionSummary}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {Object.values(LocalObstructionType).map((type) => {
              const active = currentSec.localObstruction === type;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => patchSector({ localObstruction: type })}
                  className={`px-3 py-2 rounded-xl text-xs font-medium border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-sky-500/12 border-sky-500 text-sky-700 dark:text-sky-300'
                      : 'bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  {LOCAL_OBSTRUCTION_META[type].label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Obstruction Proximity */}
        {currentSec.localObstruction !== LocalObstructionType.NONE_OPEN && (
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-2">
              Obstruction Proximity / Height
            </label>
            <div className="grid grid-cols-2 gap-2">
              {Object.values(ObstructionProximity).map((prox) => {
                const active = currentSec.proximity === prox;
                return (
                  <button
                    key={prox}
                    type="button"
                    onClick={() => patchSector({ proximity: prox })}
                    className={`px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-sky-500/12 border-sky-500 text-sky-700 dark:text-sky-300'
                        : 'bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {OBSTRUCTION_PROXIMITY_META[prox].label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Manual Multiplier Override */}
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-3.5">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {currentSec.manualMultiplierOverride != null
                ? 'Manual Sector Override'
                : `Auto WMO Physics (${autoMult.toFixed(2)}×)`}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular font-bold text-sky-600 dark:text-sky-400">
                {effectiveMult.toFixed(2)}×
              </span>
              {currentSec.manualMultiplierOverride != null && (
                <button
                  type="button"
                  onClick={() => patchSector({ manualMultiplierOverride: null })}
                  className="inline-flex items-center gap-1 text-[11px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Auto
                </button>
              )}
            </div>
          </div>
          <input
            type="range"
            min={MIN_SECTOR_MULTIPLIER}
            max={MAX_SECTOR_MULTIPLIER}
            step={0.01}
            value={effectiveMult}
            onChange={(e) => patchSector({ manualMultiplierOverride: Number(e.target.value) })}
            className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
            aria-label={`Sector ${selectedSector} multiplier`}
          />
          <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
            <span>{MIN_SECTOR_MULTIPLIER.toFixed(2)}×</span>
            <span>Auto: {autoMult.toFixed(2)}×</span>
            <span>{MAX_SECTOR_MULTIPLIER.toFixed(2)}×</span>
          </div>
        </div>
      </div>
    </div>
  );
};
