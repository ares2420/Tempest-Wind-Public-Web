import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  Compass,
  Droplets,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Mountain,
  Radio,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  CompassSector8,
  DEFAULT_SITE_CALIBRATION,
  SectorSiteCalibration,
  SiteCalibrationConfig,
  StationConnectionConfig,
  TempestPreferences,
  WindAlertSource,
  WindUnit,
} from '../engine/types';
import {
  computeAglHeightMultiplier,
  getMountainRidgeSectors,
  getValleyHollowSectors,
  MAX_RAIN_GAUGE_MULTIPLIER,
  MAX_TRUE_NORTH_OFFSET_DEG,
  MIN_RAIN_GAUGE_MULTIPLIER,
  MIN_TRUE_NORTH_OFFSET_DEG,
  VALLEY_COLD_POOL_BOUNDS,
} from '../engine/calibration';
import { formatWindValue, windUnitLabel } from '../engine/units';
import {
  fetchAndComputeGpsCalibration,
  TopographicCalibrationOutcome,
} from '../engine/topographic';
import {
  extractReadableErrorMessage,
  sanitizePersonalAccessToken,
  weatherFlowClient,
} from '../services/weatherFlow';
import {
  getNotificationPermission,
  requestBrowserNotificationPermission,
  sendBrowserNotification,
} from '../services/notifications';
import { SiteCompassEditor } from './SiteCompassEditor';

interface SettingsScreenProps {
  preferences: TempestPreferences;
  onUpdatePreferences: (updater: (prev: TempestPreferences) => TempestPreferences) => void;
  onClearCredentials: () => void;
  onTriggerTestInAppAlert: () => void;
}

const ARROW_COLOR_PRESETS = [
  { name: 'Sky', hex: '#38BDF8' },
  { name: 'Emerald', hex: '#10B981' },
  { name: 'Amber', hex: '#F59E0B' },
  { name: 'Crimson', hex: '#EF4444' },
  { name: 'Indigo', hex: '#818CF8' },
  { name: 'White', hex: '#F8FAFC' },
];

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  preferences,
  onUpdatePreferences,
  onClearCredentials,
  onTriggerTestInAppAlert,
}) => {
  const [showToken, setShowToken] = useState(false);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoveredList, setDiscoveredList] = useState<StationConnectionConfig[]>([]);
  const [discoverSuccess, setDiscoverSuccess] = useState<string | null>(null);

  const [isCalibratingGps, setIsCalibratingGps] = useState(false);
  const [preserveObstructions, setPreserveObstructions] = useState(false);
  const [gpsOutcome, setGpsOutcome] = useState<TopographicCalibrationOutcome | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());

  const { stationConnection, siteCalibration } = preferences;
  const activeWindUnit = preferences.windUnit;
  const activeUnitLabel = windUnitLabel(activeWindUnit);

  // Auto-populate account station/device list when opening Settings with a saved token
  useEffect(() => {
    const cleaned = sanitizePersonalAccessToken(preferences.personalAccessToken);
    if (!cleaned || discoveredList.length > 0) return;
    let cancelled = false;
    weatherFlowClient
      .discoverStations(cleaned)
      .then((list) => {
        if (!cancelled && list.length > 0) {
          setDiscoveredList(list);
        }
      })
      .catch(() => {
        // Silent background lookup; explicit Discover & Connect reports errors
      });
    return () => {
      cancelled = true;
    };
  }, [preferences.personalAccessToken, discoveredList.length]);

  const updateStation = (partial: Partial<StationConnectionConfig>) => {
    onUpdatePreferences((prev) => ({
      ...prev,
      stationConnection: { ...prev.stationConnection, ...partial },
    }));
  };

  const runGpsCalibrationForStation = async (
    targetStation: StationConnectionConfig,
    baseCalibration: SiteCalibrationConfig,
    keepManualObstructions: boolean
  ) => {
    setIsCalibratingGps(true);
    setGpsError(null);
    try {
      const outcome = await fetchAndComputeGpsCalibration({
        stationConnection: targetStation,
        existingCalibration: baseCalibration,
        preserveLocalObstructions: keepManualObstructions,
      });
      setGpsOutcome(outcome);
      onUpdatePreferences((prev) => ({
        ...prev,
        stationConnection: {
          ...prev.stationConnection,
          elevationMeters:
            prev.stationConnection.elevationMeters ??
            Math.round(outcome.stationElevationMeters * 10) / 10,
        },
        siteCalibration: outcome.updatedConfig,
      }));
    } catch (err) {
      setGpsError(err instanceof Error ? err.message : 'GPS terrain calibration failed.');
    } finally {
      setIsCalibratingGps(false);
    }
  };

  const handleDiscoverStation = async () => {
    const cleanedToken = sanitizePersonalAccessToken(preferences.personalAccessToken);
    if (!cleanedToken) {
      setDiscoverError('Enter your WeatherFlow Personal Access Token first.');
      return;
    }
    if (cleanedToken !== preferences.personalAccessToken) {
      onUpdatePreferences((prev) => ({ ...prev, personalAccessToken: cleanedToken }));
    }
    setIsDiscovering(true);
    setDiscoverError(null);
    setDiscoverSuccess(null);
    try {
      const stations = await weatherFlowClient.discoverStations(cleanedToken);
      if (stations.length === 0) {
        setDiscoverError('No Tempest stations found for this token.');
        setDiscoveredList([]);
        return;
      }
      setDiscoveredList(stations);
      const chosen = stations[0];
      const nextBaseCalibration: SiteCalibrationConfig = {
        ...siteCalibration,
        sensorAglMeters: chosen.sensorAglMeters ?? siteCalibration.sensorAglMeters,
        stationElevationMeters: chosen.elevationMeters ?? siteCalibration.stationElevationMeters,
      };
      onUpdatePreferences((prev) => ({
        ...prev,
        personalAccessToken: cleanedToken,
        stationConnection: chosen,
        siteCalibration: {
          ...prev.siteCalibration,
          sensorAglMeters: chosen.sensorAglMeters ?? prev.siteCalibration.sensorAglMeters,
          stationElevationMeters:
            chosen.elevationMeters ?? prev.siteCalibration.stationElevationMeters,
        },
      }));
      setDiscoverSuccess(
        `Connected to ${chosen.stationName} (Station ${chosen.stationId}, Device ${chosen.deviceId}).`
      );
      setIsDiscovering(false);

      // Automatically trigger GPS Topographic & 200m OSM Map Feature Calibration
      if (chosen.latitudeDeg != null && chosen.longitudeDeg != null) {
        await runGpsCalibrationForStation(chosen, nextBaseCalibration, false);
      }
      return;
    } catch (err) {
      setDiscoverError(extractReadableErrorMessage(err));
    } finally {
      setIsDiscovering(false);
    }
  };

  const handleSelectDiscoveredStation = async (st: StationConnectionConfig) => {
    const nextBaseCalibration: SiteCalibrationConfig = {
      ...siteCalibration,
      sensorAglMeters: st.sensorAglMeters ?? siteCalibration.sensorAglMeters,
      stationElevationMeters: st.elevationMeters ?? siteCalibration.stationElevationMeters,
    };
    onUpdatePreferences((prev) => ({
      ...prev,
      stationConnection: st,
      siteCalibration: {
        ...prev.siteCalibration,
        sensorAglMeters: st.sensorAglMeters ?? prev.siteCalibration.sensorAglMeters,
        stationElevationMeters: st.elevationMeters ?? prev.siteCalibration.stationElevationMeters,
      },
    }));
    setDiscoverSuccess(
      `Switched to ${st.stationName} (Station ${st.stationId}, Device ${st.deviceId}).`
    );
    if (st.latitudeDeg != null && st.longitudeDeg != null) {
      await runGpsCalibrationForStation(st, nextBaseCalibration, false);
    }
  };

  const handleRunGpsCalibration = async () => {
    const mergedStation: StationConnectionConfig = {
      ...stationConnection,
      elevationMeters:
        stationConnection.elevationMeters ?? siteCalibration.stationElevationMeters,
      sensorAglMeters: siteCalibration.sensorAglMeters ?? stationConnection.sensorAglMeters,
    };
    await runGpsCalibrationForStation(mergedStation, siteCalibration, preserveObstructions);
  };

  const handleSectorUpdate = (sector: CompassSector8, updated: SectorSiteCalibration) => {
    onUpdatePreferences((prev) => ({
      ...prev,
      siteCalibration: {
        ...prev.siteCalibration,
        hasManualEdits: true,
        sectorCalibrations: {
          ...prev.siteCalibration.sectorCalibrations,
          [sector]: updated,
        },
      },
    }));
  };

  const handleToggleBrowserNotifs = async () => {
    if (preferences.browserNotificationsEnabled) {
      onUpdatePreferences((prev) => ({ ...prev, browserNotificationsEnabled: false }));
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    setNotifPerm(perm);
    if (perm === 'granted') {
      onUpdatePreferences((prev) => ({ ...prev, browserNotificationsEnabled: true }));
    }
  };

  const aglMult = computeAglHeightMultiplier(siteCalibration.sensorAglMeters);

  return (
    <div className="space-y-5 max-w-4xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
          Station &amp; Calibration Settings
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          All credentials and calibration profiles are stored locally in your browser&apos;s localStorage.
        </p>
      </div>

      {/* SECTION 1: WeatherFlow Connection */}
      <section className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="w-4 h-4 text-sky-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              WeatherFlow Tempest Connection
            </h2>
          </div>
          {(preferences.personalAccessToken || stationConnection.stationId) && (
            <button
              type="button"
              onClick={() => {
                onClearCredentials();
                setDiscoveredList([]);
                setDiscoverSuccess(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Credentials
            </button>
          )}
        </div>

        {/* PAT Input */}
        <div>
          <label
            htmlFor="tempest-pat-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            WeatherFlow Personal Access Token
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <input
                id="tempest-pat-input"
                type={showToken ? 'text' : 'password'}
                value={preferences.personalAccessToken}
                onChange={(e) =>
                  onUpdatePreferences((prev) => ({ ...prev, personalAccessToken: e.target.value }))
                }
                placeholder="Paste your Tempest Personal Access Token (saved locally)"
                autoComplete="off"
                className="w-full rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] px-3.5 py-2.5 pr-10 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setShowToken((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label={showToken ? 'Hide token' : 'Show token'}
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="button"
              onClick={handleDiscoverStation}
              disabled={isDiscovering}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              {isDiscovering && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Discover &amp; Connect
            </button>
          </div>
          {discoverError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 mt-1.5">{discoverError}</p>
          )}
          {discoverSuccess && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1.5 flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              {discoverSuccess}
            </p>
          )}
        </div>

        {/* Multi-station & multi-device dropdown when account has >1 station or Tempest device */}
        {discoveredList.length > 1 && (
          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#DCE3EE] dark:border-[#1E293B] p-3.5">
            <label
              htmlFor="tempest-station-device-select"
              className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
            >
              Select Station / Device ({discoveredList.length} Tempest units found)
            </label>
            <select
              id="tempest-station-device-select"
              value={`${stationConnection.stationId ?? ''}_${stationConnection.deviceId ?? ''}`}
              onChange={(e) => {
                const chosen = discoveredList.find(
                  (st) => `${st.stationId ?? ''}_${st.deviceId ?? ''}` === e.target.value
                );
                if (chosen) {
                  void handleSelectDiscoveredStation(chosen);
                }
              }}
              className="w-full rounded-xl bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 cursor-pointer"
            >
              {discoveredList.map((st) => {
                const key = `${st.stationId ?? ''}_${st.deviceId ?? ''}`;
                const devTag = st.deviceName
                  ? ` · ${st.deviceName}`
                  : st.sensorSerial
                  ? ` · ${st.sensorSerial}`
                  : '';
                const aglTag =
                  st.sensorAglMeters != null ? ` · ${st.sensorAglMeters.toFixed(1)}m AGL` : '';
                return (
                  <option key={key} value={key}>
                    {st.stationName}
                    {devTag} (Station {st.stationId} · Device {st.deviceId}
                    {aglTag})
                  </option>
                );
              })}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
              Switching station or Tempest device updates GPS elevation, mounting height, live stream, and terrain calibration automatically.
            </p>
          </div>
        )}

        {/* Station Metadata Fields (All blank by default) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#E6ECF5] dark:border-[#1E293B]">
          <FieldInput
            label="Station Name"
            value={stationConnection.stationName}
            placeholder="Blank until discovered"
            onChange={(v) => updateStation({ stationName: v })}
          />
          <FieldInput
            label="Station ID"
            value={stationConnection.stationId != null ? String(stationConnection.stationId) : ''}
            placeholder="e.g. 12345"
            onChange={(v) => {
              const n = v.trim() === '' ? null : Number(v);
              updateStation({ stationId: n != null && Number.isFinite(n) ? Math.floor(n) : null });
            }}
          />
          <FieldInput
            label="Tempest Device ID"
            value={stationConnection.deviceId != null ? String(stationConnection.deviceId) : ''}
            placeholder="e.g. 67890"
            onChange={(v) => {
              const n = v.trim() === '' ? null : Number(v);
              updateStation({ deviceId: n != null && Number.isFinite(n) ? Math.floor(n) : null });
            }}
          />
          <FieldInput
            label="Sensor Serial"
            value={stationConnection.sensorSerial}
            placeholder="ST-00000000"
            onChange={(v) => updateStation({ sensorSerial: v })}
          />
          <FieldInput
            label="GPS Latitude"
            value={stationConnection.latitudeDeg != null ? String(stationConnection.latitudeDeg) : ''}
            placeholder="Decimal degrees"
            onChange={(v) => {
              const n = v.trim() === '' ? null : Number(v);
              updateStation({ latitudeDeg: n != null && Number.isFinite(n) ? n : null });
            }}
          />
          <FieldInput
            label="GPS Longitude"
            value={stationConnection.longitudeDeg != null ? String(stationConnection.longitudeDeg) : ''}
            placeholder="Decimal degrees"
            onChange={(v) => {
              const n = v.trim() === '' ? null : Number(v);
              updateStation({ longitudeDeg: n != null && Number.isFinite(n) ? n : null });
            }}
          />
          <FieldInput
            label="Station Elevation (m)"
            value={
              stationConnection.elevationMeters != null
                ? String(stationConnection.elevationMeters)
                : siteCalibration.stationElevationMeters != null
                ? String(siteCalibration.stationElevationMeters)
                : ''
            }
            placeholder="Auto from WeatherFlow / DEM"
            onChange={(v) => {
              const n = v.trim() === '' ? null : Number(v);
              const valid = n != null && Number.isFinite(n) ? n : null;
              onUpdatePreferences((prev) => ({
                ...prev,
                stationConnection: { ...prev.stationConnection, elevationMeters: valid },
                siteCalibration: { ...prev.siteCalibration, stationElevationMeters: valid },
              }));
            }}
          />
          <FieldInput
            label="Mounting Height AGL (m)"
            value={
              siteCalibration.sensorAglMeters != null
                ? String(siteCalibration.sensorAglMeters)
                : stationConnection.sensorAglMeters != null
                ? String(stationConnection.sensorAglMeters)
                : ''
            }
            placeholder="Auto from Tempest device agl"
            onChange={(v) => {
              const n = v.trim() === '' ? null : Number(v);
              const valid = n != null && Number.isFinite(n) ? n : null;
              onUpdatePreferences((prev) => ({
                ...prev,
                stationConnection: { ...prev.stationConnection, sensorAglMeters: valid },
                siteCalibration: { ...prev.siteCalibration, sensorAglMeters: valid },
              }));
            }}
          />
        </div>
      </section>

      {/* SECTION 2: GPS Topographic & Map Feature Auto-Calibration */}
      <section className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Mountain className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                GPS Topographic &amp; Map Feature Auto-Calibration
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Scans 17 Open-Meteo elevation points (station + 8 compass sectors at 1.0 km &amp; 3.0 km) plus OpenStreetMap buildings &amp; woods within 200 m to configure macro terrain, local obstructions, and Valley Cold Pool detection automatically.
            </p>
          </div>

          <button
            type="button"
            onClick={handleRunGpsCalibration}
            disabled={isCalibratingGps}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {isCalibratingGps ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <MapPin className="w-3.5 h-3.5" />
            )}
            {isCalibratingGps
              ? 'Scanning Terrain & Map...'
              : siteCalibration.gpsAutoCalibrated
              ? 'Re-run GPS Auto-Calibration'
              : 'Run GPS Auto-Calibration'}
          </button>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={preserveObstructions}
            onChange={(e) => setPreserveObstructions(e.target.checked)}
            className="rounded border-slate-400 accent-sky-500"
          />
          Preserve my manual local obstructions (skip OSM 200 m building/tree overwrite)
        </label>

        {gpsError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {gpsError}
          </div>
        )}

        {(siteCalibration.gpsAutoCalibrated || gpsOutcome) && (() => {
          const ridgeSectors = gpsOutcome
            ? gpsOutcome.detectedRidgeSectors
            : getMountainRidgeSectors(siteCalibration);
          const hilltopSectors = gpsOutcome
            ? gpsOutcome.detectedHilltopSectors
            : getValleyHollowSectors(siteCalibration);
          const bannerText =
            gpsOutcome?.summaryBanner ??
            siteCalibration.gpsLastScanSummary ??
            `GPS Terrain Scan Complete • ${
              siteCalibration.valleyColdPool.enabled
                ? `Valley Basin Detected (+${Math.round(siteCalibration.detectedMaxRidgeReliefMeters ?? 0)}m relief)`
                : 'Terrain Profile Calibrated'
            }`;
          const scannedAtLabel = siteCalibration.gpsAutoCalibratedAtMs
            ? new Date(siteCalibration.gpsAutoCalibratedAtMs).toLocaleString([], {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })
            : null;
          const mapIncluded = gpsOutcome?.mapScanIncluded ?? siteCalibration.gpsMapScanIncluded;

          return (
            <div className="space-y-3">
              {/* Timestamped Status Banner */}
              <div className="rounded-xl bg-emerald-500/10 dark:bg-emerald-500/12 border border-emerald-500/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200 leading-snug">
                      {bannerText}
                    </div>
                    <div className="text-[11px] text-emerald-700/90 dark:text-emerald-300/80 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      {mapIncluded ? (
                        <span>
                          OSM 200 m map scan included
                          {gpsOutcome
                            ? ` (${gpsOutcome.osmBuildingsDetected} buildings, ${gpsOutcome.osmWoodsDetected} wooded features)`
                            : ''}
                        </span>
                      ) : (
                        <span>
                          Terrain-only calibration
                          {gpsOutcome?.mapFallbackReason ? ` (${gpsOutcome.mapFallbackReason})` : ''}
                        </span>
                      )}
                      {scannedAtLabel && <span>• Scanned {scannedAtLabel}</span>}
                    </div>
                  </div>
                </div>
              </div>

              {/* 4-Column Topographic Summary Strip */}
              <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/75 border border-[#E6ECF5] dark:border-[#1E293B] p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Station Elev</div>
                  <div className="font-mono-tabular font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                    {siteCalibration.stationElevationMeters != null
                      ? `${siteCalibration.stationElevationMeters.toFixed(1)} m (${Math.round(
                          siteCalibration.stationElevationMeters * 3.28084
                        )} ft)`
                      : '--'}
                  </div>
                  {siteCalibration.demElevationMeters != null &&
                    siteCalibration.stationElevationMeters != null &&
                    Math.abs(
                      siteCalibration.demElevationMeters - siteCalibration.stationElevationMeters
                    ) >= 1 && (
                      <div className="text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
                        DEM ref: {siteCalibration.demElevationMeters.toFixed(1)} m
                      </div>
                    )}
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    3 km Ridge Relief
                  </div>
                  <div className="font-mono-tabular font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                    {siteCalibration.detectedMaxRidgeReliefMeters != null
                      ? `+${siteCalibration.detectedMaxRidgeReliefMeters.toFixed(1)} m max`
                      : '—'}
                    {siteCalibration.detectedAvgRidgeReliefMeters != null && (
                      <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400 ml-1">
                        (avg +{siteCalibration.detectedAvgRidgeReliefMeters.toFixed(0)}m)
                      </span>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    Valley Cold Pool
                  </div>
                  <div className="font-mono-tabular font-bold text-sky-600 dark:text-sky-400 mt-0.5">
                    {siteCalibration.valleyColdPool.enabled
                      ? `ON (${siteCalibration.valleyColdPool.elevationOffsetFt} ft)`
                      : 'OFF'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    Ridges / Hilltops
                  </div>
                  <div className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {ridgeSectors.length > 0
                      ? `Ridges: ${ridgeSectors.join(', ')}`
                      : hilltopSectors.length > 0
                      ? `Hilltop drop: ${hilltopSectors.join(', ')}`
                      : 'Open / Gentle'}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </section>

      {/* SECTION 3: 8-Direction Site Compass */}
      <section className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              8-Direction Site Compass Calibration
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              WMO / Wieringa boundary-layer aerodynamic roughness &amp; wake-shelter multipliers per compass sector.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdatePreferences((prev) => ({
                ...prev,
                siteCalibration: { ...DEFAULT_SITE_CALIBRATION },
                openTerrainTrim: 1.0,
                rainCalibrationTrim: 1.0,
              }))
            }
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset to Neutral
          </button>
        </div>

        <SiteCompassEditor
          siteCalibration={siteCalibration}
          onUpdateSector={handleSectorUpdate}
        />
      </section>

      {/* SECTION 4: True North Offset, Sensor AGL & Valley Cold Pool */}
      <section className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Compass className="w-4 h-4 text-sky-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            True North Offset, Mounting Height &amp; Valley Cold Pool
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* True North Offset */}
          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-4">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                True North Offset
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono-tabular font-bold text-sky-600 dark:text-sky-400">
                  {siteCalibration.trueNorthOffsetDeg >= 0 ? '+' : ''}
                  {siteCalibration.trueNorthOffsetDeg}°
                </span>
                {siteCalibration.trueNorthOffsetDeg !== 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePreferences((prev) => ({
                        ...prev,
                        siteCalibration: { ...prev.siteCalibration, trueNorthOffsetDeg: 0 },
                      }))
                    }
                    className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    Zero
                  </button>
                )}
              </div>
            </div>
            <input
              type="range"
              min={MIN_TRUE_NORTH_OFFSET_DEG}
              max={MAX_TRUE_NORTH_OFFSET_DEG}
              step={1}
              value={siteCalibration.trueNorthOffsetDeg}
              onChange={(e) =>
                onUpdatePreferences((prev) => ({
                  ...prev,
                  siteCalibration: {
                    ...prev.siteCalibration,
                    trueNorthOffsetDeg: Number(e.target.value),
                  },
                }))
              }
              className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
            />
            <div className="flex justify-between text-[10px] font-mono text-slate-400 mt-1">
              <span>-180°</span>
              <span>0° Aligned</span>
              <span>+180°</span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
              Corrects mounting alignment or magnetic declination across live wind, wind rose, and exposure sectors.
            </p>
          </div>

          {/* Sensor AGL Height */}
          <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-4">
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Sensor Height Above Ground (AGL)
              </span>
              <span className="font-mono-tabular font-bold text-sky-600 dark:text-sky-400">
                AGL ×{aglMult.toFixed(2)}
              </span>
            </div>
            <input
              type="number"
              min={1.5}
              max={30}
              step={0.1}
              value={siteCalibration.sensorAglMeters ?? ''}
              placeholder="Default 10.0 m (WMO standard)"
              onChange={(e) => {
                const raw = e.target.value.trim();
                const parsed = raw === '' ? null : Number(raw);
                const val =
                  parsed != null && Number.isFinite(parsed)
                    ? Math.min(30, Math.max(0.5, parsed))
                    : null;
                onUpdatePreferences((prev) => ({
                  ...prev,
                  siteCalibration: {
                    ...prev.siteCalibration,
                    sensorAglMeters: val,
                  },
                }));
              }}
              className="w-full rounded-lg bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
              Max 30 m / 100 ft · Log-law height adjustment to WMO 10m standard reference height (1.5 m – 30 m).
            </p>
          </div>
        </div>

        {/* Rain Gauge Calibration Slider (0.80x – 1.30x) */}
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Droplets className="w-4 h-4 text-sky-500 shrink-0" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Rain Gauge Calibration Multiplier
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Fine-tune Tempest haptic rain accumulation against a co-located CoCoRaHS / tipping-bucket gauge (default 1.00x).
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular text-xs font-bold text-sky-600 dark:text-sky-400">
                {preferences.rainCalibrationTrim.toFixed(2)}x
              </span>
              {Math.abs(preferences.rainCalibrationTrim - 1.0) > 0.005 && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences((prev) => ({
                      ...prev,
                      rainCalibrationTrim: 1.0,
                      siteCalibration: { ...prev.siteCalibration, rainGaugeMultiplier: 1.0 },
                    }))
                  }
                  className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                >
                  Reset 1.00x
                </button>
              )}
            </div>
          </div>
          <input
            type="range"
            min={MIN_RAIN_GAUGE_MULTIPLIER}
            max={MAX_RAIN_GAUGE_MULTIPLIER}
            step={0.01}
            value={preferences.rainCalibrationTrim}
            onChange={(e) => {
              const nextTrim = Number(e.target.value);
              onUpdatePreferences((prev) => ({
                ...prev,
                rainCalibrationTrim: nextTrim,
                siteCalibration: { ...prev.siteCalibration, rainGaugeMultiplier: nextTrim },
              }));
            }}
            className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
            aria-label="Rain gauge calibration multiplier"
          />
          <div className="flex justify-between text-[10px] font-mono-tabular text-slate-500 dark:text-slate-400">
            <span>{MIN_RAIN_GAUGE_MULTIPLIER.toFixed(2)}x</span>
            <span>1.00x (Neutral)</span>
            <span>{MAX_RAIN_GAUGE_MULTIPLIER.toFixed(2)}x</span>
          </div>
        </div>

        {/* Valley Cold Pool Config */}
        <div className="rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17]/70 border border-[#E6ECF5] dark:border-[#1E293B] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Valley Cold Pool Detection
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Auto-enabled for enclosed basins when surrounding terrain rises &gt; +30 m (~100 ft) across 3+ compass sectors without exposed hilltop drops.
              </p>
            </div>
            <input
              type="checkbox"
              checked={siteCalibration.valleyColdPool.enabled}
              onChange={(e) =>
                onUpdatePreferences((prev) => ({
                  ...prev,
                  siteCalibration: {
                    ...prev.siteCalibration,
                    valleyColdPool: {
                      ...prev.siteCalibration.valleyColdPool,
                      enabled: e.target.checked,
                    },
                  },
                }))
              }
              className="w-4 h-4 accent-sky-500 cursor-pointer shrink-0"
              aria-label="Enable Valley Cold Pool Detection"
            />
          </div>

          <div
            className={`grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2.5 border-t border-[#E6ECF5] dark:border-[#1E293B] transition-opacity ${
              siteCalibration.valleyColdPool.enabled ? 'opacity-100' : 'opacity-65'
            }`}
          >
            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-500">Ridge Relief</span>
                <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
                  {siteCalibration.valleyColdPool.elevationOffsetFt} ft
                </span>
              </div>
              <input
                type="range"
                min={VALLEY_COLD_POOL_BOUNDS.MIN_ELEVATION_OFFSET_FT}
                max={VALLEY_COLD_POOL_BOUNDS.MAX_ELEVATION_OFFSET_FT}
                step={25}
                value={siteCalibration.valleyColdPool.elevationOffsetFt}
                onChange={(e) =>
                  onUpdatePreferences((prev) => ({
                    ...prev,
                    siteCalibration: {
                      ...prev.siteCalibration,
                      valleyColdPool: {
                        ...prev.siteCalibration.valleyColdPool,
                        elevationOffsetFt: Number(e.target.value),
                      },
                    },
                  }))
                }
                className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
                aria-label="Valley Cold Pool ridge relief in feet"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-500">Calm Wind Limit</span>
                <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
                  {formatWindValue(
                    siteCalibration.valleyColdPool.calmWindThresholdMph,
                    activeWindUnit,
                    1
                  )}{' '}
                  {activeUnitLabel}
                </span>
              </div>
              <input
                type="range"
                min={VALLEY_COLD_POOL_BOUNDS.MIN_CALM_WIND_THRESHOLD_MPH}
                max={VALLEY_COLD_POOL_BOUNDS.MAX_CALM_WIND_THRESHOLD_MPH}
                step={0.5}
                value={siteCalibration.valleyColdPool.calmWindThresholdMph}
                onChange={(e) =>
                  onUpdatePreferences((prev) => ({
                    ...prev,
                    siteCalibration: {
                      ...prev.siteCalibration,
                      valleyColdPool: {
                        ...prev.siteCalibration.valleyColdPool,
                        calmWindThresholdMph: Number(e.target.value),
                      },
                    },
                  }))
                }
                className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
                aria-label="Valley Cold Pool calm wind threshold"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] mb-1">
                <span className="text-slate-500">Dew Pt Spread</span>
                <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
                  ≤ {siteCalibration.valleyColdPool.dewPointSpreadThresholdF.toFixed(1)}°F
                </span>
              </div>
              <input
                type="range"
                min={VALLEY_COLD_POOL_BOUNDS.MIN_DEW_POINT_SPREAD_F}
                max={VALLEY_COLD_POOL_BOUNDS.MAX_DEW_POINT_SPREAD_F}
                step={0.5}
                value={siteCalibration.valleyColdPool.dewPointSpreadThresholdF}
                onChange={(e) =>
                  onUpdatePreferences((prev) => ({
                    ...prev,
                    siteCalibration: {
                      ...prev.siteCalibration,
                      valleyColdPool: {
                        ...prev.siteCalibration.valleyColdPool,
                        dewPointSpreadThresholdF: Number(e.target.value),
                      },
                    },
                  }))
                }
                className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
                aria-label="Valley Cold Pool dew point spread threshold"
              />
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 5: Alerts, Browser Notifications & Appearance */}
      <section className="rounded-[20px] bg-white dark:bg-[#111827] border border-[#DCE3EE] dark:border-[#1E293B] p-5 space-y-5">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Alerts, Notifications &amp; Display
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Alert Thresholds */}
          <div className="space-y-4">
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span className="font-medium text-slate-800 dark:text-slate-200">
                Enable In-App Weather Alerts
              </span>
              <input
                type="checkbox"
                checked={preferences.alertsEnabled}
                onChange={(e) =>
                  onUpdatePreferences((prev) => ({ ...prev, alertsEnabled: e.target.checked }))
                }
                className="w-4 h-4 accent-sky-500"
              />
            </label>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-600 dark:text-slate-400">High Gust Alert Threshold</span>
                <span className="font-mono-tabular font-bold text-amber-600 dark:text-amber-400">
                  {formatWindValue(preferences.gustThresholdMph, activeWindUnit, 0)} {activeUnitLabel}
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={60}
                step={1}
                value={Math.max(5, Math.min(60, Math.round(preferences.gustThresholdMph)))}
                onChange={(e) =>
                  onUpdatePreferences((prev) => ({
                    ...prev,
                    gustThresholdMph: Number(e.target.value),
                  }))
                }
                className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
              />
              <div className="flex justify-between text-[10px] font-mono-tabular text-slate-400 dark:text-slate-500 mt-1">
                <span>
                  {formatWindValue(5, activeWindUnit, 0)} {activeUnitLabel}
                </span>
                <span>
                  {formatWindValue(30, activeWindUnit, 0)} {activeUnitLabel}
                </span>
                <span>
                  {formatWindValue(60, activeWindUnit, 0)} {activeUnitLabel}
                </span>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1.5">
                <span className="text-slate-600 dark:text-slate-400">Lightning Alert Radius</span>
                <span className="font-mono-tabular font-bold text-rose-600 dark:text-rose-400">
                  {preferences.lightningAlertDistanceMi.toFixed(0)} mi
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={40}
                step={1}
                value={preferences.lightningAlertDistanceMi}
                onChange={(e) =>
                  onUpdatePreferences((prev) => ({
                    ...prev,
                    lightningAlertDistanceMi: Number(e.target.value),
                  }))
                }
                className="w-full tempest-slider bg-slate-200 dark:bg-slate-800 rounded-full h-1.5"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleToggleBrowserNotifs}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  preferences.browserNotificationsEnabled
                    ? 'bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300'
                    : 'bg-[#F4F6FA] dark:bg-[#0B0F17] border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-300'
                }`}
              >
                {preferences.browserNotificationsEnabled
                  ? 'Browser Push Enabled'
                  : notifPerm === 'denied'
                  ? 'Browser Notifications Blocked'
                  : 'Enable Browser Notifications'}
              </button>

              <button
                type="button"
                onClick={() => {
                  onTriggerTestInAppAlert();
                  sendBrowserNotification({
                    title: 'Tempest Wind Alert Test',
                    body: `${preferences.windAlertSource !== WindAlertSource.RAW_SENSOR ? '10m Adjusted' : 'Raw Sensor'} gust threshold (${formatWindValue(preferences.gustThresholdMph, activeWindUnit, 0)} ${activeUnitLabel}) and lightning radar (${preferences.lightningAlertDistanceMi} mi) alerts are active.`,
                    tag: 'tempest_test',
                    cooldownMs: 0,
                    enabled: preferences.browserNotificationsEnabled,
                  });
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-medium bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] text-slate-700 dark:text-slate-300 hover:border-sky-500 cursor-pointer"
              >
                Test Alert
              </button>
            </div>
          </div>

          {/* Theme, Unit & Compass Arrow Color */}
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800 dark:text-slate-200">Color Theme</span>
              <div className="inline-flex p-0.5 rounded-lg bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]">
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences((prev) => ({ ...prev, darkModeEnabled: true }))
                  }
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    preferences.darkModeEnabled
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Dark
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePreferences((prev) => ({ ...prev, darkModeEnabled: false }))
                  }
                  className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                    !preferences.darkModeEnabled
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Light
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800 dark:text-slate-200">Wind Units</span>
              <div className="inline-flex p-0.5 rounded-lg bg-[#EEF2F7] dark:bg-[#1A2234] border border-[#DCE3EE] dark:border-[#1E293B]">
                {[WindUnit.MPH, WindUnit.KNOTS].map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => onUpdatePreferences((prev) => ({ ...prev, windUnit: u }))}
                    className={`px-3 py-1 rounded-md text-xs font-mono font-semibold cursor-pointer ${
                      preferences.windUnit === u
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {u === WindUnit.MPH ? 'mph' : 'kt'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200 mb-2">
                Compass Pointer Color
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {ARROW_COLOR_PRESETS.map((preset) => {
                  const selected =
                    preferences.compassArrowColor.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      onClick={() =>
                        onUpdatePreferences((prev) => ({
                          ...prev,
                          compassArrowColor: preset.hex,
                        }))
                      }
                      title={preset.name}
                      className={`w-7 h-7 rounded-full border-2 cursor-pointer transition-transform ${
                        selected ? 'scale-110 border-slate-900 dark:border-white' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                      aria-label={`Set compass pointer color to ${preset.name}`}
                    />
                  );
                })}
                <input
                  type="color"
                  value={preferences.compassArrowColor}
                  onChange={(e) =>
                    onUpdatePreferences((prev) => ({
                      ...prev,
                      compassArrowColor: e.target.value,
                    }))
                  }
                  className="w-7 h-7 rounded-full overflow-hidden border border-slate-400 cursor-pointer"
                  aria-label="Custom compass arrow color"
                />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

const FieldInput: React.FC<{
  label: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}> = ({ label, value, placeholder, onChange }) => (
  <div>
    <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
      {label}
    </label>
    <input
      type="text"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-xl bg-[#F4F6FA] dark:bg-[#0B0F17] border border-[#DCE3EE] dark:border-[#1E293B] px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
    />
  </div>
);
