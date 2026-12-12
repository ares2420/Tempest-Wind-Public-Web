import React, { useEffect, useState } from 'react';
import { PrecipitationPhase, StreamStatus, WindUnit } from '../engine/types';

export const CompassScalePillToggle: React.FC<{
  is10mMode: boolean;
  onSelect10mMode: (is10m: boolean) => void;
}> = ({ is10mMode, onSelect10mMode }) => (
  <div
    className="inline-flex items-center p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B] shrink-0"
    role="group"
    aria-label="Compass wind scale"
  >
    <button
      type="button"
      onClick={() => onSelect10mMode(false)}
      className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        !is10mMode
          ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
      }`}
    >
      Raw
    </button>
    <button
      type="button"
      onClick={() => onSelect10mMode(true)}
      className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        is10mMode
          ? 'bg-sky-600 text-white dark:bg-sky-400 dark:text-slate-950'
          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
      }`}
    >
      10m
    </button>
  </div>
);

export const UnitPillToggle: React.FC<{
  selectedUnit: WindUnit;
  onSelectUnit: (unit: WindUnit) => void;
}> = ({ selectedUnit, onSelectUnit }) => (
  <div
    className="inline-flex items-center p-0.5 rounded-full bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B] shrink-0"
    role="group"
    aria-label="Wind speed unit"
  >
    <button
      type="button"
      onClick={() => onSelectUnit(WindUnit.MPH)}
      className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        selectedUnit === WindUnit.MPH
          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
      }`}
    >
      mph
    </button>
    <button
      type="button"
      onClick={() => onSelectUnit(WindUnit.KNOTS)}
      className={`px-2.5 py-1 text-[11px] font-mono font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        selectedUnit === WindUnit.KNOTS
          ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
      }`}
    >
      kt
    </button>
  </div>
);

export const StreamStatusInline: React.FC<{
  status: StreamStatus;
  lastUpdatedMs: number;
}> = ({ status, lastUpdatedMs }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const ageSec = lastUpdatedMs > 0 ? Math.max(0, Math.floor((nowMs - lastUpdatedMs) / 1000)) : null;
  const ageText =
    ageSec === null
      ? 'No packets yet'
      : ageSec < 60
      ? `${ageSec}s ago`
      : `${Math.floor(ageSec / 60)}m ${ageSec % 60}s ago`;

  const dotColor =
    status.kind === 'connected'
      ? 'bg-emerald-500'
      : status.kind === 'connecting' || status.kind === 'reconnecting'
      ? 'bg-amber-500'
      : status.kind === 'error'
      ? 'bg-rose-500'
      : 'bg-slate-400 dark:bg-slate-600';

  const statusLabel =
    status.kind === 'connected'
      ? 'Live WebSocket'
      : status.kind === 'connecting'
      ? 'Connecting...'
      : status.kind === 'reconnecting'
      ? `Reconnecting (#${status.attempt})`
      : status.kind === 'error'
      ? 'Stream Error'
      : 'Unconfigured';

  return (
    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 min-w-0">
      <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
      <span className="font-medium truncate">{statusLabel}</span>
      <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
        ·
      </span>
      <span className="font-mono-tabular text-[11px] whitespace-nowrap">{ageText}</span>
    </div>
  );
};

export const PrecipitationTypePill: React.FC<{
  phase: PrecipitationPhase;
}> = ({ phase }) => {
  const styles: Record<PrecipitationPhase, { label: string; cls: string }> = {
    [PrecipitationPhase.DRY]: {
      label: 'Dry',
      cls: 'text-slate-500 dark:text-slate-400',
    },
    [PrecipitationPhase.RAIN]: {
      label: 'Rain',
      cls: 'text-sky-600 dark:text-sky-400 font-semibold',
    },
    [PrecipitationPhase.COLD_RAIN]: {
      label: 'Cold Rain',
      cls: 'text-cyan-600 dark:text-cyan-400 font-semibold',
    },
    [PrecipitationPhase.WINTRY_MIX]: {
      label: 'Wintry Mix',
      cls: 'text-indigo-600 dark:text-indigo-400 font-semibold',
    },
    [PrecipitationPhase.SLEET]: {
      label: 'Sleet',
      cls: 'text-violet-600 dark:text-violet-400 font-semibold',
    },
    [PrecipitationPhase.FREEZING_RAIN]: {
      label: 'Freezing Rain',
      cls: 'text-rose-600 dark:text-rose-400 font-bold',
    },
    [PrecipitationPhase.SNOW]: {
      label: 'Snow',
      cls: 'text-sky-500 dark:text-sky-300 font-bold',
    },
  };
  const cfg = styles[phase];
  return <span className={`text-[11px] font-mono whitespace-nowrap ${cfg.cls}`}>{cfg.label}</span>;
};
