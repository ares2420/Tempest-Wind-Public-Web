import {
  DEFAULT_SITE_CALIBRATION,
  HistoryPoint,
  HistoryRange,
  SiteCalibrationConfig,
  StationConnectionConfig,
  StormObservation,
} from '../engine/types';
import {
  applyTrueNorthOffset,
  calibrateRainIncrementBase,
} from '../engine/calibration';
import {
  calculateDeltaTF,
  calculateDewPointF,
  calculateWetBulbTempF,
  isValidBarometerInHg,
} from '../engine/meteorology';
import {
  celsiusToFahrenheit,
  clamp,
  kmToMiles,
  mbToInHg,
  mmToInches,
  mpsToMph,
} from '../engine/units';

const MAX_VALID_WIND_MPH = 120.0;
const MAX_VALID_STRIKE_DIST_KM = 100.0;
const EVT_STRIKE_MAX_AGE_MS = 5 * 60_000;

/**
 * Strict WeatherFlow Tempest obs_st physical haptic rain register indices:
 * - [12]: Rain Accumulation over reporting interval (mm) -> raw physical haptic sensor
 * - [18]: Local Day Rain Accumulation since station midnight (mm) -> raw physical haptic sensor
 *
 * STRICTLY BANNED (never read anywhere in this client):
 * - [19]: NC Rain Accumulation (nc_rain / NearCast interval)
 * - [20]: Local Day NC Rain Accumulation (NearCast daily total)
 * - JSON fields: nc_rain, precip_accum_local_day_final, precip_accum_local_yesterday_final
 */
const OBS_ST_IDX_RAIN_INTERVAL_MM = 12;
const OBS_ST_IDX_LOCAL_DAY_RAIN_MM = 18;

export function parseRawHapticRainIntervalIn(row: readonly unknown[]): number {
  const rawMm = row[OBS_ST_IDX_RAIN_INTERVAL_MM];
  if (typeof rawMm !== 'number' || !Number.isFinite(rawMm) || rawMm <= 0) return 0;
  return mmToInches(rawMm);
}

export function parseRawHapticLocalDayRainIn(row: readonly unknown[]): number | null {
  const rawMm = row[OBS_ST_IDX_LOCAL_DAY_RAIN_MM];
  if (typeof rawMm !== 'number' || !Number.isFinite(rawMm) || rawMm < 0) return null;
  return mmToInches(rawMm);
}

export type WeatherFlowSocketEvent =
  | { type: 'connected' }
  | {
      type: 'rapid_wind';
      timestampMs: number;
      speedMph: number;
      directionDeg: number;
    }
  | {
      type: 'obs_st';
      timestampMs: number;
      windLullMph: number;
      windAvgMph: number;
      windGustMph: number;
      windDirectionDeg: number;
      stationPressureMb: number;
      pressureInHg: number;
      isSeaLevelPressureCalibrated: boolean;
      airTempF: number;
      humidityPct: number;
      illuminanceLux: number;
      uvIndex: number;
      solarRadiationWm2: number;
      rainIntervalIn: number;
      localDayRainIn: number | null;
      lightningCount: number;
      lightningAvgDistanceMi: number | null;
      batteryVolts: number;
    }
  | {
      type: 'evt_strike';
      timestampMs: number;
      distanceMi: number;
      energy: number;
    }
  | {
      type: 'evt_precip';
      timestampMs: number;
    }
  | {
      type: 'disconnected';
      reason: string;
    };

export interface DeviceHistoryResult {
  chartPoints: HistoryPoint[];
  rawPoints: HistoryPoint[];
}

interface RawStationDeviceDto {
  device_id?: number;
  serial_number?: string;
  device_type?: string;
  device_meta?: {
    agl?: number;
    name?: string;
    environment?: string;
  };
}

interface RawStationMetadataDto {
  station_id?: number;
  name?: string;
  public_name?: string;
  latitude?: number;
  longitude?: number;
  elevation?: number;
  station_meta?: {
    elevation?: number;
  };
  timezone?: string;
  devices?: RawStationDeviceDto[];
}

export function historyRangeDurationSec(range: HistoryRange): number {
  switch (range) {
    case HistoryRange.HOURS_24:
      return 24 * 3600;
    case HistoryRange.DAYS_7:
      return 7 * 24 * 3600;
    case HistoryRange.DAYS_30:
      return 30 * 24 * 3600;
    case HistoryRange.CUSTOM:
      return 48 * 3600;
  }
}

export function aggregateHistoryPoints(points: HistoryPoint[], targetBuckets = 24): HistoryPoint[] {
  if (points.length <= targetBuckets) return points;
  const result: HistoryPoint[] = [];
  const bucketSize = points.length / targetBuckets;
  for (let i = 0; i < targetBuckets; i++) {
    const start = Math.floor(i * bucketSize);
    const end = Math.min(points.length, Math.floor((i + 1) * bucketSize));
    if (start >= end) continue;
    const slice = points.slice(start, end);
    let sumAvg = 0;
    let minLull = Infinity;
    let maxGust = 0;
    let sinSum = 0;
    let cosSum = 0;
    let sumRawRain = 0;
    let sumCalRain = 0;
    let pressureSum = 0;
    let pressureCount = 0;
    let dpSum = 0;
    let dpCount = 0;

    for (const pt of slice) {
      sumAvg += pt.avgMph;
      if (pt.lullMph < minLull) minLull = pt.lullMph;
      if (pt.gustMph > maxGust) maxGust = pt.gustMph;
      const rad = (pt.directionDeg * Math.PI) / 180;
      const weight = Math.max(0.2, pt.avgMph);
      sinSum += Math.sin(rad) * weight;
      cosSum += Math.cos(rad) * weight;
      sumRawRain += pt.rawRainIn;
      sumCalRain += pt.calibratedRainBaseIn;
      if (pt.pressureInHg != null) {
        pressureSum += pt.pressureInHg;
        pressureCount++;
      }
      if (pt.dewPointF != null) {
        dpSum += pt.dewPointF;
        dpCount++;
      }
    }

    const avgDirDeg = (((Math.atan2(sinSum, cosSum) * 180) / Math.PI) + 360) % 360;
    const midPt = slice[Math.floor(slice.length / 2)];
    result.push({
      timestampMs: midPt.timestampMs,
      avgMph: sumAvg / slice.length,
      lullMph: Number.isFinite(minLull) ? minLull : 0,
      gustMph: maxGust,
      directionDeg: Math.round(avgDirDeg),
      rawRainIn: sumRawRain,
      calibratedRainBaseIn: sumCalRain,
      pressureInHg: pressureCount > 0 ? pressureSum / pressureCount : null,
      dewPointF: dpCount > 0 ? dpSum / dpCount : null,
    });
  }
  return result;
}

export const UNAUTHORIZED_TOKEN_MESSAGE =
  'Invalid or unauthorized Personal Access Token. Please verify your 36-character token from tempestwx.com.';

export function sanitizePersonalAccessToken(rawToken: string): string {
  return rawToken.trim().replace(/^(?:bearer\s+)+/i, '').trim();
}

export function extractReadableErrorMessage(err: unknown, httpStatus?: number): string {
  if (httpStatus === 401 || httpStatus === 403) {
    return UNAUTHORIZED_TOKEN_MESSAGE;
  }
  if (typeof err === 'string') {
    const trimmed = err.trim();
    if (trimmed && trimmed !== '[object Object]') return trimmed;
  }
  if (err instanceof Error) {
    const msg = typeof err.message === 'string' ? err.message.trim() : '';
    if (msg && msg !== '[object Object]') return msg;
  }
  if (err && typeof err === 'object') {
    const obj = err as Record<string, any>;
    const statusCode = Number(obj?.status?.status_code ?? obj?.statusCode ?? obj?.code);
    if (statusCode === 401 || statusCode === 403) {
      return UNAUTHORIZED_TOKEN_MESSAGE;
    }
    if (typeof obj?.status?.status_message === 'string' && obj.status.status_message.trim()) {
      return obj.status.status_message.trim();
    }
    if (typeof obj?.error === 'string' && obj.error.trim() && obj.error.trim() !== '[object Object]') {
      return obj.error.trim();
    }
    if (obj?.error && typeof obj.error === 'object') {
      const nested = extractReadableErrorMessage(obj.error);
      if (nested) return nested;
    }
    if (typeof obj?.message === 'string' && obj.message.trim() && obj.message.trim() !== '[object Object]') {
      return obj.message.trim();
    }
    try {
      const serialized = JSON.stringify(err);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // Fall through to generic fallback
    }
  }
  return httpStatus
    ? `WeatherFlow API returned HTTP ${httpStatus}`
    : 'Station discovery failed. Please check your token and network connection.';
}

/**
 * Converts raw hardware station pressure (obs[6], mb) to US Imperial inHg (mb × 0.02953),
 * applying standard WMO hypsometric sea-level reduction when station elevation is known.
 */
export function rawStationPressureMbToInHg(
  stationPressureMb: number,
  elevationMeters: number | null,
  airTempC: number | null
): number {
  if (
    elevationMeters != null &&
    Number.isFinite(elevationMeters) &&
    elevationMeters >= -500 &&
    elevationMeters <= 6000 &&
    Math.abs(elevationMeters) >= 1
  ) {
    const tC = airTempC != null && Number.isFinite(airTempC) ? clamp(airTempC, -50, 60) : 15.0;
    const denom = tC + 0.0065 * elevationMeters + 273.15;
    if (denom > 100) {
      const seaLevelMb = stationPressureMb * Math.pow(1 - (0.0065 * elevationMeters) / denom, -5.257);
      if (Number.isFinite(seaLevelMb) && seaLevelMb >= 800 && seaLevelMb <= 1120) {
        return mbToInHg(seaLevelMb);
      }
    }
  }
  return mbToInHg(stationPressureMb);
}

/**
 * Converts a sorted array of 24h StormObservations into History & Trends raw + chart buckets
 * so History & Trends is populated immediately from the initial 24h REST backfill.
 */
export function stormObservationsToHistoryResult(
  observations: StormObservation[]
): DeviceHistoryResult {
  const rawPoints: HistoryPoint[] = observations.map((o) => ({
    timestampMs: o.timestampMs,
    avgMph: o.avgMph,
    lullMph: o.lullMph,
    gustMph: o.gustMph,
    directionDeg: o.directionDeg,
    rawRainIn: o.rainIntervalIn,
    localDayRainIn: o.localDayRainIn ?? null,
    calibratedRainBaseIn: calibrateRainIncrementBase(o.rainIntervalIn, o.rainRateInHr),
    pressureInHg: isValidBarometerInHg(o.pressureInHg) ? o.pressureInHg : null,
    dewPointF: o.dewPointF,
    airTempF: o.airTempF,
    relativeHumidityPct: o.relativeHumidityPct,
    stationPressureMb: o.stationPressureMb,
    solarRadiationWm2: o.solarRadiationWm2,
  }));

  return {
    chartPoints: aggregateHistoryPoints(rawPoints, 24),
    rawPoints,
  };
}

class WeatherFlowClient {
  private stationElevationMeters: number | null = null;

  private parseValidWindMpsToMph(mps: unknown): number | null {
    if (typeof mps !== 'number' || !Number.isFinite(mps) || mps < 0) return null;
    const mph = mpsToMph(mps);
    return Number.isFinite(mph) && mph >= 0 && mph <= MAX_VALID_WIND_MPH ? mph : null;
  }

  public setStationElevationMeters(elevationMeters: number | null | undefined): void {
    this.stationElevationMeters =
      typeof elevationMeters === 'number' &&
      Number.isFinite(elevationMeters) &&
      elevationMeters >= -500 &&
      elevationMeters <= 9000
        ? elevationMeters
        : null;
  }

  public resetStationCalibration(): void {
    this.stationElevationMeters = null;
  }

  private static readonly REST_BASE = 'https://swd.weatherflow.com/swd/rest';

  private async fetchWeatherFlowJson(endpointPath: string, token: string, queryParams?: Record<string, string | number>): Promise<any> {
    const cleanedToken = sanitizePersonalAccessToken(token);
    const params = new URLSearchParams();
    if (queryParams) {
      for (const [k, v] of Object.entries(queryParams)) {
        params.set(k, String(v));
      }
    }
    params.set('token', cleanedToken);
    const url = `${WeatherFlowClient.REST_BASE}${endpointPath}?${params.toString()}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text || null;
    }
    if (!res.ok) {
      throw new Error(extractReadableErrorMessage(data, res.status));
    }
    const wfStatusCode = Number(data?.status?.status_code);
    if (wfStatusCode === 401 || wfStatusCode === 403) {
      throw new Error(UNAUTHORIZED_TOKEN_MESSAGE);
    }
    if (Number.isFinite(wfStatusCode) && wfStatusCode !== 0 && wfStatusCode !== 200) {
      throw new Error(extractReadableErrorMessage(data, wfStatusCode));
    }
    return data ?? {};
  }

  public async discoverStations(token: string): Promise<StationConnectionConfig[]> {
    const cleaned = sanitizePersonalAccessToken(token);
    if (!cleaned) return [];
    const data = await this.fetchWeatherFlowJson('/stations', cleaned);
    const stations: RawStationMetadataDto[] = Array.isArray(data?.stations) ? data.stations : [];

    const results: StationConnectionConfig[] = [];

    for (const st of stations) {
      if (st.station_id == null || !Array.isArray(st.devices) || st.devices.length === 0) {
        continue;
      }
      const devices = st.devices;
      const stDevices = devices.filter(
        (d) => d.device_type?.toUpperCase() === 'ST' && d.device_id != null
      );
      const targetDevices =
        stDevices.length > 0
          ? stDevices
          : devices.filter((d) => d.device_id != null).slice(0, 1);

      const rawElev = st.station_meta?.elevation ?? st.elevation;
      const stationElevationM =
        typeof rawElev === 'number' && Number.isFinite(rawElev) && rawElev >= -500 && rawElev <= 9000
          ? rawElev
          : null;

      const stationBaseName =
        st.name?.trim() || st.public_name?.trim() || `Station ${st.station_id}`;
      const lat =
        typeof st.latitude === 'number' && Number.isFinite(st.latitude) ? st.latitude : null;
      const lon =
        typeof st.longitude === 'number' && Number.isFinite(st.longitude) ? st.longitude : null;
      const tz = st.timezone ?? '';

      for (const dev of targetDevices) {
        const rawAgl = dev.device_meta?.agl;
        const sensorAglM =
          typeof rawAgl === 'number' && Number.isFinite(rawAgl) && rawAgl >= 0.2 && rawAgl <= 100
            ? rawAgl
            : null;
        const rawDeviceName = dev.device_meta?.name?.trim() || '';

        results.push({
          stationName: stationBaseName,
          deviceName: rawDeviceName,
          stationId: st.station_id ?? null,
          deviceId: dev.device_id ?? null,
          sensorSerial: dev.serial_number ?? '',
          latitudeDeg: lat,
          longitudeDeg: lon,
          elevationMeters: stationElevationM,
          sensorAglMeters: sensorAglM,
          timezoneId: tz,
        });
      }
    }

    return results;
  }

  public async fetchDeviceHistory(params: {
    token: string;
    range: HistoryRange;
    deviceId: number;
    elevationMeters?: number | null;
    siteCalibration?: SiteCalibrationConfig;
  }): Promise<DeviceHistoryResult> {
    const nowSec = Math.floor(Date.now() / 1000);
    const startSec = nowSec - historyRangeDurationSec(params.range);
    return this.fetchDeviceHistoryWindow({
      token: params.token,
      startEpochSec: startSec,
      endEpochSec: nowSec,
      deviceId: params.deviceId,
      elevationMeters: params.elevationMeters,
      siteCalibration: params.siteCalibration,
    });
  }

  public async fetchDeviceHistoryWindow(params: {
    token: string;
    startEpochSec: number;
    endEpochSec: number;
    deviceId: number;
    elevationMeters?: number | null;
    siteCalibration?: SiteCalibrationConfig;
  }): Promise<DeviceHistoryResult> {
    const {
      token,
      startEpochSec,
      endEpochSec,
      deviceId,
      elevationMeters,
      siteCalibration = DEFAULT_SITE_CALIBRATION,
    } = params;

    if (elevationMeters !== undefined) {
      this.setStationElevationMeters(elevationMeters);
    }

    const cleanStart = Math.floor(startEpochSec);
    const cleanEnd = Math.floor(Math.max(endEpochSec, cleanStart + 60));
    const totalSpanSec = cleanEnd - cleanStart;
    const MAX_SPAN_SEC = 365 * 24 * 3600;
    if (totalSpanSec > MAX_SPAN_SEC) {
      throw new Error('Custom date range cannot exceed 365 days.');
    }

    // WeatherFlow's /observations/device/{device_id} endpoint enforces a 5-day single-call window limit.
    // Automatically split larger ranges into sequential chunks and merge/deduplicate chronologically.
    const MAX_CHUNK_SEC = 5 * 24 * 3600;
    const chunks: Array<{ start: number; end: number }> = [];
    for (let cursor = cleanStart; cursor < cleanEnd; cursor += MAX_CHUNK_SEC) {
      const chunkStart = cursor === cleanStart ? cursor : cursor + 1;
      const chunkEnd = Math.min(cleanEnd, cursor + MAX_CHUNK_SEC);
      if (chunkStart <= chunkEnd) {
        chunks.push({ start: chunkStart, end: chunkEnd });
      }
    }

    const endpoint = `/observations/device/${encodeURIComponent(String(deviceId))}`;
    const combinedRows: Array<{ row: unknown[]; bucketStepMin: number | null }> = [];
    const CONCURRENCY = 3;

    for (let i = 0; i < chunks.length; i += CONCURRENCY) {
      const batch = chunks.slice(i, i + CONCURRENCY);
      const responses = await Promise.all(
        batch.map((chunk) =>
          this.fetchWeatherFlowJson(endpoint, token, {
            time_start: chunk.start,
            time_end: chunk.end,
          })
        )
      );
      for (const data of responses) {
        const rawBucketMin = Number(data?.bucket_step_minutes);
        const bucketStepMin =
          Number.isFinite(rawBucketMin) && rawBucketMin >= 1 && rawBucketMin <= 1440
            ? rawBucketMin
            : null;
        if (Array.isArray(data?.obs)) {
          for (const row of data.obs) {
            combinedRows.push({ row, bucketStepMin });
          }
        }
      }
    }

    // Deduplicate by timestamp (seconds) across chunk boundaries and sort ascending
    const rowByTs = new Map<number, { row: unknown[]; bucketStepMin: number | null }>();
    for (const entry of combinedRows) {
      const r = entry.row;
      if (!Array.isArray(r) || r.length < 5 || typeof r[0] !== 'number' || !Number.isFinite(r[0])) {
        continue;
      }
      const tsSec = Math.floor(r[0]);
      if (tsSec >= cleanStart && tsSec <= cleanEnd) {
        rowByTs.set(tsSec, entry);
      }
    }

    const validEntries = Array.from(rowByTs.entries())
      .sort((a, b) => a[0] - b[0])
      .map((entry) => entry[1]);

    const defaultStepMin =
      validEntries.length >= 2
        ? clamp((Number(validEntries[1].row[0]) - Number(validEntries[0].row[0])) / 60.0, 1.0, 180.0)
        : 1.0;

    let prevTsSec: number | null = null;
    const rawRows: HistoryPoint[] = [];

    // Strictly map raw Tempest obs_st physical hardware registers (NEVER read obs[19] / obs[20] NearCast nc_rain):
    // [0] epoch_s, [1] wind_lull m/s, [2] wind_avg m/s, [3] wind_gust m/s, [4] wind_dir deg,
    // [6] station_pressure mb, [7] air_temp °C, [8] rh %, [11] solar W/m²,
    // [12] raw haptic interval rain (mm), [18] raw haptic local day rain accumulation (mm)
    for (const { row, bucketStepMin } of validEntries) {
      const tsSec = Number(row[0]);
      if (!Number.isFinite(tsSec) || tsSec <= 0) continue;
      const lullMph = row[1] == null ? 0 : this.parseValidWindMpsToMph(row[1]);
      const avgMph = row[2] == null ? 0 : this.parseValidWindMpsToMph(row[2]);
      const gustMph = row[3] == null ? avgMph : this.parseValidWindMpsToMph(row[3]);
      if (lullMph == null || avgMph == null || gustMph == null) continue;

      const rawDirDeg = clamp(Math.round(Number(row[4] ?? 0)), 0, 360);
      const dirDeg = applyTrueNorthOffset(siteCalibration, rawDirDeg);
      const inferredStepMin =
        prevTsSec != null ? clamp((tsSec - prevTsSec) / 60.0, 1.0, 180.0) : defaultStepMin;
      const stepMin = bucketStepMin ?? inferredStepMin;
      prevTsSec = tsSec;

      const stationPressureMb =
        typeof row[6] === 'number' && Number.isFinite(row[6]) && row[6] >= 700 && row[6] <= 1100
          ? row[6]
          : null;
      const tempC = typeof row[7] === 'number' && Number.isFinite(row[7]) ? row[7] : null;
      const pressureInHg =
        stationPressureMb != null
          ? rawStationPressureMbToInHg(stationPressureMb, this.stationElevationMeters, tempC)
          : null;
      const airTempF = tempC != null ? celsiusToFahrenheit(tempC) : null;
      const relativeHumidityPct =
        typeof row[8] === 'number' && Number.isFinite(row[8]) ? clamp(Math.round(row[8]), 1, 100) : null;
      const dewPointF =
        airTempF != null && relativeHumidityPct != null
          ? calculateDewPointF(airTempF, relativeHumidityPct)
          : null;
      const solarRadiationWm2 =
        typeof row[11] === 'number' && Number.isFinite(row[11]) ? Math.max(0, Math.round(row[11])) : null;

      // Strictly parse physical haptic rain: obs_st[12] interval mm ÷ 25.4 & obs_st[18] local day mm ÷ 25.4.
      // Never read obs_st[19] (nc_rain) or obs_st[20] (Local Day NC Rain).
      const rainIn = parseRawHapticRainIntervalIn(row);
      const localDayRainIn = parseRawHapticLocalDayRainIn(row);
      const rawRateInHr = rainIn > 0 ? (rainIn / stepMin) * 60.0 : 0;
      const calBaseIn = calibrateRainIncrementBase(rainIn, rawRateInHr);

      rawRows.push({
        timestampMs: tsSec * 1000,
        avgMph,
        lullMph,
        gustMph,
        directionDeg: dirDeg,
        rawRainIn: rainIn,
        localDayRainIn,
        calibratedRainBaseIn: calBaseIn,
        pressureInHg,
        dewPointF,
        airTempF,
        relativeHumidityPct,
        stationPressureMb,
        solarRadiationWm2,
      });
    }

    const spanHours = Math.max(1, totalSpanSec / 3600);
    const targetBuckets = spanHours <= 36 ? 24 : spanHours <= 7 * 24 ? 28 : spanHours <= 31 * 24 ? 36 : 48;

    return {
      chartPoints: aggregateHistoryPoints(rawRows, targetBuckets),
      rawPoints: rawRows,
    };
  }

  public async fetchStormWindowObservations(params: {
    token: string;
    hours?: number;
    deviceId: number;
    elevationMeters?: number | null;
    siteCalibration?: SiteCalibrationConfig;
  }): Promise<StormObservation[]> {
    const {
      token,
      hours = 24,
      deviceId,
      elevationMeters,
      siteCalibration = DEFAULT_SITE_CALIBRATION,
    } = params;

    if (elevationMeters !== undefined) {
      this.setStationElevationMeters(elevationMeters);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const startSec = nowSec - clamp(hours, 1, 24) * 3600;
    const data = await this.fetchWeatherFlowJson(
      `/observations/device/${encodeURIComponent(String(deviceId))}`,
      token,
      { time_start: startSec, time_end: nowSec }
    );

    const obsRows: unknown[][] = Array.isArray(data?.obs) ? data.obs : [];
    const rawBucketStepMin = Number(data?.bucket_step_minutes);
    const bucketStepMin =
      Number.isFinite(rawBucketStepMin) && rawBucketStepMin >= 1 && rawBucketStepMin <= 180
        ? rawBucketStepMin
        : 1.0;
    const results: StormObservation[] = [];

    for (const row of obsRows) {
      if (!Array.isArray(row) || row.length < 7) continue;
      const tsSec = Number(row[0]);
      if (!Number.isFinite(tsSec) || tsSec <= 0) continue;

      const lullMph = row[1] == null ? 0 : this.parseValidWindMpsToMph(row[1]);
      const avgMph = row[2] == null ? 0 : this.parseValidWindMpsToMph(row[2]);
      const gustMph = row[3] == null ? avgMph : this.parseValidWindMpsToMph(row[3]);
      if (lullMph == null || avgMph == null || gustMph == null) continue;

      const rawDirDeg = clamp(Math.round(Number(row[4] ?? 0)), 0, 360);
      const dirDeg = applyTrueNorthOffset(siteCalibration, rawDirDeg);
      const stationPressureMb =
        typeof row[6] === 'number' && Number.isFinite(row[6]) && row[6] >= 700 && row[6] <= 1100
          ? row[6]
          : 1013.25;
      const tempC = typeof row[7] === 'number' && Number.isFinite(row[7]) ? row[7] : null;
      const pressureInHg = rawStationPressureMbToInHg(
        stationPressureMb,
        this.stationElevationMeters,
        tempC
      );

      const humidityPct =
        typeof row[8] === 'number' && Number.isFinite(row[8]) ? clamp(Math.round(row[8]), 0, 100) : null;
      const illuminanceLux =
        typeof row[9] === 'number' && Number.isFinite(row[9]) ? Math.max(0, Math.round(row[9])) : null;
      const uvIndex =
        typeof row[10] === 'number' && Number.isFinite(row[10]) ? Math.max(0, row[10]) : null;
      const solarWm2 =
        typeof row[11] === 'number' && Number.isFinite(row[11]) ? Math.max(0, Math.round(row[11])) : null;

      // Strictly parse physical haptic rain registers:
      // obs_st[12] = 1-minute interval rain (mm ÷ 25.4 = in, × 60 for raw in/hr rate)
      // obs_st[18] = Local Day Rain Accumulation (mm ÷ 25.4 = in)
      // NEVER read obs_st[19] (nc_rain) or obs_st[20] (Local Day NC Rain).
      const rainIn = parseRawHapticRainIntervalIn(row);
      const localDayRainIn = parseRawHapticLocalDayRainIn(row);

      const strikeCount =
        typeof row[15] === 'number' && Number.isFinite(row[15]) ? Math.max(0, Math.floor(row[15])) : 0;
      const strikeDistKm = typeof row[14] === 'number' && Number.isFinite(row[14]) ? row[14] : 0;
      const lightningAvgDistanceMi =
        strikeCount >= 1 && strikeDistKm > 0 && strikeDistKm <= MAX_VALID_STRIKE_DIST_KM
          ? kmToMiles(strikeDistKm)
          : null;
      const batteryVolts =
        typeof row[16] === 'number' && Number.isFinite(row[16]) && row[16] > 0 ? row[16] : null;

      const airTempF = tempC != null ? celsiusToFahrenheit(tempC) : null;
      const dewPointF =
        airTempF != null && humidityPct != null ? calculateDewPointF(airTempF, humidityPct) : null;
      const wetBulbTempF =
        airTempF != null && humidityPct != null
          ? calculateWetBulbTempF(airTempF, humidityPct, stationPressureMb)
          : null;
      const deltaTF =
        airTempF != null && wetBulbTempF != null ? calculateDeltaTF(airTempF, wetBulbTempF) : null;

      results.push({
        timestampMs: tsSec * 1000,
        avgMph,
        lullMph,
        gustMph,
        directionDeg: dirDeg,
        pressureInHg,
        stationPressureMb,
        airTempF,
        relativeHumidityPct: humidityPct,
        dewPointF,
        wetBulbTempF,
        deltaTF,
        solarRadiationWm2: solarWm2,
        illuminanceLux,
        uvIndex,
        batteryVolts,
        rainIntervalIn: rainIn,
        localDayRainIn,
        rainRateInHr: (rainIn / bucketStepMin) * 60.0,
        lightningCount: strikeCount,
        lightningAvgDistanceMi,
        isRawObsSt: true,
        isVerifiedLive: true,
      });
    }

    const deduped = new Map<number, StormObservation>();
    for (const obs of results) {
      deduped.set(obs.timestampMs, obs);
    }
    return Array.from(deduped.values()).sort((a, b) => a.timestampMs - b.timestampMs);
  }

  public parseSocketMessage(rawJson: string): WeatherFlowSocketEvent | null {
    try {
      const json = JSON.parse(rawJson);
      switch (json?.type) {
        case 'rapid_wind': {
          const ob = json.ob;
          if (!Array.isArray(ob) || ob.length < 3 || ob[0] == null || ob[1] == null || ob[2] == null) {
            return null;
          }
          const epochSec = Number(ob[0]);
          if (!Number.isFinite(epochSec) || epochSec <= 0) return null;
          const speedMph = this.parseValidWindMpsToMph(ob[1]);
          if (speedMph == null) return null;
          const dirDeg = Math.round(Number(ob[2]));
          if (!Number.isFinite(dirDeg) || dirDeg < 0 || dirDeg > 360) return null;
          return {
            type: 'rapid_wind',
            timestampMs: epochSec * 1000,
            speedMph,
            directionDeg: dirDeg,
          };
        }

        case 'obs_st': {
          const ob = Array.isArray(json.obs) ? json.obs[0] : null;
          if (!Array.isArray(ob) || ob.length < 17 || ob[0] == null) return null;
          const epochSec = Number(ob[0]);
          if (!Number.isFinite(epochSec) || epochSec <= 0) return null;
          const lullMph = ob[1] == null ? 0 : this.parseValidWindMpsToMph(ob[1]);
          const avgMph = ob[2] == null ? 0 : this.parseValidWindMpsToMph(ob[2]);
          const gustMph = ob[3] == null ? avgMph : this.parseValidWindMpsToMph(ob[3]);
          if (lullMph == null || avgMph == null || gustMph == null) return null;

          const dirDeg = clamp(Math.round(Number(ob[4] ?? 0)), 0, 360);
          const stationPressureMb =
            typeof ob[6] === 'number' && Number.isFinite(ob[6]) && ob[6] >= 700 && ob[6] <= 1100
              ? ob[6]
              : 1013.25;
          const tempC = typeof ob[7] === 'number' && Number.isFinite(ob[7]) ? ob[7] : 18.0;
          const pressureInHg = rawStationPressureMbToInHg(
            stationPressureMb,
            this.stationElevationMeters,
            tempC
          );
          const humidity = clamp(Math.round(typeof ob[8] === 'number' ? ob[8] : 50), 0, 100);
          const lux = Math.max(0, Math.round(typeof ob[9] === 'number' ? ob[9] : 0));
          const uv = Math.max(0, typeof ob[10] === 'number' && Number.isFinite(ob[10]) ? ob[10] : 0);
          const solar = Math.max(0, Math.round(typeof ob[11] === 'number' ? ob[11] : 0));
          // Strictly parse physical haptic rain: obs_st[12] (1-min interval mm ÷ 25.4) & obs_st[18] (local day mm ÷ 25.4).
          // NEVER read obs_st[19] (nc_rain) or obs_st[20] (Local Day NC Rain).
          const rainIntervalIn = parseRawHapticRainIntervalIn(ob);
          const localDayRainIn = parseRawHapticLocalDayRainIn(ob);

          const strikeCount =
            typeof ob[15] === 'number' && Number.isFinite(ob[15]) ? Math.max(0, Math.floor(ob[15])) : 0;
          const strikeDistKm = typeof ob[14] === 'number' && Number.isFinite(ob[14]) ? ob[14] : 0;
          const validStrikeDistMi =
            strikeCount >= 1 && strikeDistKm > 0 && strikeDistKm <= MAX_VALID_STRIKE_DIST_KM
              ? kmToMiles(strikeDistKm)
              : null;
          const battery = typeof ob[16] === 'number' && Number.isFinite(ob[16]) ? ob[16] : 2.75;

          return {
            type: 'obs_st',
            timestampMs: epochSec * 1000,
            windLullMph: lullMph,
            windAvgMph: avgMph,
            windGustMph: gustMph,
            windDirectionDeg: dirDeg,
            stationPressureMb,
            pressureInHg,
            isSeaLevelPressureCalibrated: true,
            airTempF: celsiusToFahrenheit(tempC),
            humidityPct: humidity,
            illuminanceLux: lux,
            uvIndex: uv,
            solarRadiationWm2: solar,
            rainIntervalIn,
            localDayRainIn,
            lightningCount: strikeCount,
            lightningAvgDistanceMi: validStrikeDistMi,
            batteryVolts: battery,
          };
        }

        case 'evt_precip': {
          const evt = json.evt;
          if (!Array.isArray(evt) || evt.length < 1 || evt[0] == null) return null;
          const epochSec = Number(evt[0]);
          if (!Number.isFinite(epochSec) || epochSec <= 0) return null;
          return { type: 'evt_precip', timestampMs: epochSec * 1000 };
        }

        case 'evt_strike': {
          const evt = json.evt;
          if (!Array.isArray(evt) || evt.length < 2 || evt[0] == null || evt[1] == null) return null;
          const epochSec = Number(evt[0]);
          if (!Number.isFinite(epochSec) || epochSec <= 0) return null;
          const strikeTsMs = epochSec * 1000;
          const nowMs = Date.now();
          if (strikeTsMs < nowMs - EVT_STRIKE_MAX_AGE_MS || strikeTsMs > nowMs + 60_000) return null;
          const distanceKm = Number(evt[1]);
          if (!Number.isFinite(distanceKm) || distanceKm <= 0 || distanceKm > MAX_VALID_STRIKE_DIST_KM) {
            return null;
          }
          const energy = typeof evt[2] === 'number' && Number.isFinite(evt[2]) ? Math.max(0, evt[2]) : 0;
          return {
            type: 'evt_strike',
            timestampMs: strikeTsMs,
            distanceMi: kmToMiles(distanceKm),
            energy,
          };
        }

        default:
          return null;
      }
    } catch {
      return null;
    }
  }

  public connectLiveStream(params: {
    token: string;
    deviceId: number;
    onEvent: (event: WeatherFlowSocketEvent) => void;
  }): () => void {
    const { token, deviceId, onEvent } = params;
    let closedByClient = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByClient) return;
      const cleanedToken = sanitizePersonalAccessToken(token);
      const wsUrl = `wss://ws.weatherflow.com/swd/data?token=${encodeURIComponent(cleanedToken)}`;
      try {
        socket = new WebSocket(wsUrl);
      } catch (err) {
        onEvent({
          type: 'disconnected',
          reason: extractReadableErrorMessage(err),
        });
        return;
      }

      socket.onopen = () => {
        attempt = 0;
        onEvent({ type: 'connected' });
        const ts = Date.now();
        socket?.send(
          JSON.stringify({
            type: 'listen_rapid_start',
            device_id: deviceId,
            id: `rapid_${ts}`,
          })
        );
        socket?.send(
          JSON.stringify({
            type: 'listen_start',
            device_id: deviceId,
            id: `obs_${ts}`,
          })
        );
      };

      socket.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          const parsed = this.parseSocketMessage(ev.data);
          if (parsed) onEvent(parsed);
        }
      };

      socket.onerror = () => {
        // Error triggers onclose; reconnect handled there
      };

      socket.onclose = (ev) => {
        if (closedByClient) return;
        const reason =
          ev.code === 1008 || ev.code === 4001
            ? UNAUTHORIZED_TOKEN_MESSAGE
            : ev.reason || `WebSocket closed (${ev.code})`;
        onEvent({ type: 'disconnected', reason });
        if (ev.code !== 1008 && ev.code !== 4001) {
          attempt++;
          const delayMs = Math.min(30_000, 1500 * Math.pow(1.7, attempt - 1));
          reconnectTimer = setTimeout(connect, delayMs);
        }
      };
    };

    connect();

    return () => {
      closedByClient = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket && socket.readyState === WebSocket.OPEN) {
        try {
          socket.send(
            JSON.stringify({
              type: 'listen_rapid_stop',
              device_id: deviceId,
              id: 'rapid_stop',
            })
          );
          socket.close(1000, 'Client detached');
        } catch {
          // Ignore close errors
        }
      } else if (socket) {
        try {
          socket.close();
        } catch {
          // Ignore
        }
      }
    };
  }
}

export const weatherFlowClient = new WeatherFlowClient();
