import {
  DEFAULT_SITE_CALIBRATION,
  HistoryPoint,
  HistoryRange,
  SiteCalibrationConfig,
  StationConnectionConfig,
  StormObservation,
  WindTelemetry,
} from '../engine/types';
import {
  applyTrueNorthOffset,
  calibrateRainIncrementBase,
  estimateOpenTerrainWind,
} from '../engine/calibration';
import {
  calculateDeltaTF,
  calculateDewPointF,
  calculateThermalComfortIndex,
  calculateWetBulbTempF,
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

class WeatherFlowClient {
  private seaLevelPressureOffsetMb = 0.0;
  private seaLevelPressureOffsetCalibrated = false;
  private calibratedStationId: number | null = null;

  private parseValidWindMpsToMph(mps: unknown): number | null {
    if (typeof mps !== 'number' || !Number.isFinite(mps) || mps < 0) return null;
    const mph = mpsToMph(mps);
    return Number.isFinite(mph) && mph >= 0 && mph <= MAX_VALID_WIND_MPH ? mph : null;
  }

  public resetSeaLevelPressureCalibration(): void {
    this.seaLevelPressureOffsetMb = 0.0;
    this.seaLevelPressureOffsetCalibrated = false;
    this.calibratedStationId = null;
  }

  public get isSeaLevelPressureCalibrated(): boolean {
    return this.seaLevelPressureOffsetCalibrated;
  }

  public get currentSeaLevelPressureOffsetMb(): number | null {
    return this.seaLevelPressureOffsetCalibrated ? this.seaLevelPressureOffsetMb : null;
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

    return stations
      .filter((st) => st.station_id != null && Array.isArray(st.devices) && st.devices.length > 0)
      .map((st) => {
        const devices = st.devices ?? [];
        const tempestDevice =
          devices.find((d) => d.device_type?.toUpperCase() === 'ST' && d.device_id != null) ??
          devices.find((d) => d.device_id != null);

        const rawElev = st.station_meta?.elevation ?? st.elevation;
        const stationElevationM =
          typeof rawElev === 'number' && Number.isFinite(rawElev) && rawElev >= -500 && rawElev <= 9000
            ? rawElev
            : null;

        const rawAgl = tempestDevice?.device_meta?.agl;
        const sensorAglM =
          typeof rawAgl === 'number' && Number.isFinite(rawAgl) && rawAgl >= 0.2 && rawAgl <= 100
            ? rawAgl
            : null;

        return {
          stationName: st.name?.trim() || st.public_name?.trim() || `Station ${st.station_id}`,
          stationId: st.station_id ?? null,
          deviceId: tempestDevice?.device_id ?? null,
          sensorSerial: tempestDevice?.serial_number ?? '',
          latitudeDeg: typeof st.latitude === 'number' && Number.isFinite(st.latitude) ? st.latitude : null,
          longitudeDeg: typeof st.longitude === 'number' && Number.isFinite(st.longitude) ? st.longitude : null,
          elevationMeters: stationElevationM,
          sensorAglMeters: sensorAglM,
          timezoneId: st.timezone ?? '',
        };
      });
  }

  public async ensureSeaLevelPressureCalibrated(token: string, stationId: number | null): Promise<void> {
    if (!stationId || stationId <= 0 || !token.trim()) return;
    if (this.seaLevelPressureOffsetCalibrated && this.calibratedStationId === stationId) return;
    try {
      await this.fetchLatestStationTelemetry({ token, stationId });
    } catch {
      // Ignore transient calibration failure; will retry on next poll
    }
  }

  public async fetchLatestStationTelemetry(params: {
    token: string;
    stationId: number;
    fallbackStationName?: string;
    siteCalibration?: SiteCalibrationConfig;
    openTerrainTrim?: number;
  }): Promise<WindTelemetry | null> {
    const {
      token,
      stationId,
      fallbackStationName = '',
      siteCalibration = DEFAULT_SITE_CALIBRATION,
      openTerrainTrim = 1.0,
    } = params;

    const data = await this.fetchWeatherFlowJson(
      `/observations/station/${encodeURIComponent(String(stationId))}`,
      token
    );
    const latest = Array.isArray(data?.obs) ? data.obs[0] : null;
    if (!latest) return null;

    const slpMb: number | null =
      typeof latest.sea_level_pressure === 'number' && Number.isFinite(latest.sea_level_pressure)
        ? latest.sea_level_pressure
        : null;
    const stationMb: number | null =
      typeof latest.barometric_pressure === 'number' && Number.isFinite(latest.barometric_pressure)
        ? latest.barometric_pressure
        : null;

    if (
      slpMb != null &&
      stationMb != null &&
      slpMb >= 850 &&
      slpMb <= 1100 &&
      stationMb >= 700 &&
      stationMb <= 1100
    ) {
      this.seaLevelPressureOffsetMb = slpMb - stationMb;
      this.seaLevelPressureOffsetCalibrated = true;
      this.calibratedStationId = stationId;
    }

    const airTempF =
      typeof latest.air_temperature === 'number' ? celsiusToFahrenheit(latest.air_temperature) : 65.0;
    const humidityPct = clamp(Math.round(latest.relative_humidity ?? 50), 0, 100);
    const liveStationPressureMb =
      stationMb != null && stationMb >= 700 && stationMb <= 1100
        ? stationMb
        : slpMb != null && slpMb >= 850 && slpMb <= 1100
        ? slpMb
        : 1013.25;
    const dewPointF =
      typeof latest.dew_point === 'number'
        ? celsiusToFahrenheit(latest.dew_point)
        : calculateDewPointF(airTempF, humidityPct);
    const wetBulbTempF = calculateWetBulbTempF(airTempF, humidityPct, liveStationPressureMb);
    const deltaTF = calculateDeltaTF(airTempF, wetBulbTempF);
    const pressureMb = slpMb ?? stationMb ?? 1013.25;

    const windAvgMph = this.parseValidWindMpsToMph(latest.wind_avg) ?? 0;
    const windGustMph = this.parseValidWindMpsToMph(latest.wind_gust) ?? windAvgMph;
    const windLullMph = this.parseValidWindMpsToMph(latest.wind_lull) ?? 0;
    const rawWindDirDeg = clamp(Math.round(latest.wind_direction ?? 0), 0, 360);
    const windDirDeg = applyTrueNorthOffset(siteCalibration, rawWindDirDeg);
    const solarWm2 = Math.max(0, Math.round(latest.solar_radiation ?? 0));

    const estOpenWindMph = estimateOpenTerrainWind(
      windAvgMph,
      windGustMph,
      windDirDeg,
      openTerrainTrim,
      siteCalibration,
      true
    ).estSustainedMph;

    const feelsLikeF = calculateThermalComfortIndex({
      airTempF,
      windSpeedMph: windAvgMph,
      relativeHumidityPct: humidityPct,
      openTerrainWindMph: estOpenWindMph,
      solarRadiationWm2: solarWm2,
    }).indexTempF;

    const obsEpochMs = typeof latest.timestamp === 'number' && latest.timestamp > 0 ? latest.timestamp * 1000 : 0;

    return {
      stationName:
        (typeof data.station_name === 'string' && data.station_name.trim()) || fallbackStationName,
      windSpeedMph: windAvgMph,
      windGustMph,
      windLullMph,
      windAvg1mMph: windAvgMph,
      windDirectionDeg: windDirDeg,
      airTempF,
      feelsLikeF,
      dewPointF,
      relativeHumidityPct: humidityPct,
      stationPressureMb: liveStationPressureMb,
      wetBulbTempF,
      deltaTF,
      pressureInHg: mbToInHg(pressureMb),
      pressureTrend: typeof latest.pressure_trend === 'string' ? latest.pressure_trend : 'steady',
      uvIndex: typeof latest.uv === 'number' && Number.isFinite(latest.uv) ? latest.uv : 0,
      solarRadiationWm2: solarWm2,
      illuminanceLux: Math.max(0, Math.round(latest.brightness ?? 0)),
      // Bypass NearCast: summed strictly from raw obs_st[12] haptic registers
      rainTodayIn: 0,
      batteryVolts: 2.75,
      lastUpdatedMs: obsEpochMs,
      isVerifiedLive: obsEpochMs > 0,
    };
  }

  public async fetchDeviceHistory(params: {
    token: string;
    range: HistoryRange;
    deviceId: number;
    stationId: number | null;
    siteCalibration?: SiteCalibrationConfig;
  }): Promise<DeviceHistoryResult> {
    const nowSec = Math.floor(Date.now() / 1000);
    const startSec = nowSec - historyRangeDurationSec(params.range);
    return this.fetchDeviceHistoryWindow({
      token: params.token,
      startEpochSec: startSec,
      endEpochSec: nowSec,
      deviceId: params.deviceId,
      stationId: params.stationId,
      siteCalibration: params.siteCalibration,
    });
  }

  public async fetchDeviceHistoryWindow(params: {
    token: string;
    startEpochSec: number;
    endEpochSec: number;
    deviceId: number;
    stationId: number | null;
    siteCalibration?: SiteCalibrationConfig;
  }): Promise<DeviceHistoryResult> {
    const {
      token,
      startEpochSec,
      endEpochSec,
      deviceId,
      stationId,
      siteCalibration = DEFAULT_SITE_CALIBRATION,
    } = params;
    await this.ensureSeaLevelPressureCalibrated(token, stationId);

    const safeEnd = Math.max(endEpochSec, startEpochSec + 3600);
    const data = await this.fetchWeatherFlowJson(
      `/observations/device/${encodeURIComponent(String(deviceId))}`,
      token,
      { time_start: startEpochSec, time_end: safeEnd }
    );

    const obsRows: unknown[][] = Array.isArray(data?.obs) ? data.obs : [];
    const validRows = obsRows
      .filter((r) => Array.isArray(r) && r.length >= 5 && typeof r[0] === 'number')
      .sort((a, b) => Number(a[0]) - Number(b[0]));

    const defaultStepMin =
      validRows.length >= 2
        ? clamp((Number(validRows[1][0]) - Number(validRows[0][0])) / 60.0, 1.0, 180.0)
        : 1.0;

    const slpCalibrated = this.seaLevelPressureOffsetCalibrated;
    const slpOffset = this.seaLevelPressureOffsetMb;
    let prevTsSec: number | null = null;
    const rawRows: HistoryPoint[] = [];

    for (const row of validRows) {
      const tsSec = Number(row[0]);
      if (!Number.isFinite(tsSec) || tsSec <= 0) continue;
      const lullMph = row[1] == null ? 0 : this.parseValidWindMpsToMph(row[1]);
      const avgMph = row[2] == null ? 0 : this.parseValidWindMpsToMph(row[2]);
      const gustMph = row[3] == null ? avgMph : this.parseValidWindMpsToMph(row[3]);
      if (lullMph == null || avgMph == null || gustMph == null) continue;

      const rawDirDeg = clamp(Math.round(Number(row[4] ?? 0)), 0, 360);
      const dirDeg = applyTrueNorthOffset(siteCalibration, rawDirDeg);
      const stepMin =
        prevTsSec != null ? clamp((tsSec - prevTsSec) / 60.0, 1.0, 180.0) : defaultStepMin;
      prevTsSec = tsSec;

      const rawPressure = typeof row[6] === 'number' && Number.isFinite(row[6]) && row[6] >= 700 && row[6] <= 1100 ? row[6] : null;
      const pressureInHg = slpCalibrated && rawPressure != null ? mbToInHg(rawPressure + slpOffset) : null;
      const airTempF = typeof row[7] === 'number' && Number.isFinite(row[7]) ? celsiusToFahrenheit(row[7]) : null;
      const humidityPct =
        typeof row[8] === 'number' && Number.isFinite(row[8]) ? clamp(Math.round(row[8]), 1, 100) : null;
      const dewPointF =
        airTempF != null && humidityPct != null ? calculateDewPointF(airTempF, humidityPct) : null;

      const rainMm = typeof row[12] === 'number' && Number.isFinite(row[12]) ? Math.max(0, row[12]) : 0;
      const rainIn = mmToInches(rainMm);
      const rawRateInHr = rainIn > 0 ? (rainIn / stepMin) * 60.0 : 0;
      const calBaseIn = calibrateRainIncrementBase(rainIn, rawRateInHr);

      rawRows.push({
        timestampMs: tsSec * 1000,
        avgMph,
        lullMph,
        gustMph,
        directionDeg: dirDeg,
        rawRainIn: rainIn,
        calibratedRainBaseIn: calBaseIn,
        pressureInHg,
        dewPointF,
      });
    }

    const spanHours = Math.max(1, (safeEnd - startEpochSec) / 3600);
    const targetBuckets = spanHours <= 36 ? 24 : spanHours <= 7 * 24 ? 28 : 32;

    return {
      chartPoints: aggregateHistoryPoints(rawRows, targetBuckets),
      rawPoints: rawRows,
    };
  }

  public async fetchStormWindowObservations(params: {
    token: string;
    hours?: number;
    deviceId: number;
    stationId: number | null;
    siteCalibration?: SiteCalibrationConfig;
  }): Promise<StormObservation[]> {
    const {
      token,
      hours = 24,
      deviceId,
      stationId,
      siteCalibration = DEFAULT_SITE_CALIBRATION,
    } = params;
    await this.ensureSeaLevelPressureCalibrated(token, stationId);

    const nowSec = Math.floor(Date.now() / 1000);
    const startSec = nowSec - clamp(hours, 1, 24) * 3600;
    const data = await this.fetchWeatherFlowJson(
      `/observations/device/${encodeURIComponent(String(deviceId))}`,
      token,
      { time_start: startSec, time_end: nowSec }
    );

    const obsRows: unknown[][] = Array.isArray(data?.obs) ? data.obs : [];
    const slpCalibrated = this.seaLevelPressureOffsetCalibrated;
    const slpOffset = this.seaLevelPressureOffsetMb;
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
        typeof row[6] === 'number' && Number.isFinite(row[6]) ? row[6] : 1013.25;
      const seaLevelPressureInHg =
        slpCalibrated && stationPressureMb >= 700 && stationPressureMb <= 1100
          ? mbToInHg(stationPressureMb + slpOffset)
          : 0;

      const tempC = typeof row[7] === 'number' && Number.isFinite(row[7]) ? row[7] : null;
      const humidityPct =
        typeof row[8] === 'number' && Number.isFinite(row[8]) ? clamp(Math.round(row[8]), 0, 100) : null;
      const illuminanceLux =
        typeof row[9] === 'number' && Number.isFinite(row[9]) ? Math.max(0, Math.round(row[9])) : null;
      const solarWm2 =
        typeof row[11] === 'number' && Number.isFinite(row[11]) ? Math.max(0, Math.round(row[11])) : null;
      const rainMm = typeof row[12] === 'number' && Number.isFinite(row[12]) ? Math.max(0, row[12]) : 0;

      const strikeCount =
        typeof row[15] === 'number' && Number.isFinite(row[15]) ? Math.max(0, Math.floor(row[15])) : 0;
      const strikeDistKm = typeof row[14] === 'number' && Number.isFinite(row[14]) ? row[14] : 0;
      const lightningAvgDistanceMi =
        strikeCount >= 1 && strikeDistKm > 0 && strikeDistKm <= MAX_VALID_STRIKE_DIST_KM
          ? kmToMiles(strikeDistKm)
          : null;

      const rainIn = mmToInches(rainMm);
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
        pressureInHg: seaLevelPressureInHg,
        stationPressureMb,
        airTempF,
        relativeHumidityPct: humidityPct,
        dewPointF,
        wetBulbTempF,
        deltaTF,
        solarRadiationWm2: solarWm2,
        illuminanceLux,
        rainIntervalIn: rainIn,
        rainRateInHr: rainIn * 60.0,
        lightningCount: strikeCount,
        lightningAvgDistanceMi,
        isRawObsSt: true,
        isVerifiedLive: true,
      });
    }

    return results.sort((a, b) => a.timestampMs - b.timestampMs);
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
            typeof ob[6] === 'number' && Number.isFinite(ob[6]) ? ob[6] : 1013.25;
          const slpCalibrated = this.seaLevelPressureOffsetCalibrated;
          const pressureInHg =
            slpCalibrated && stationPressureMb >= 700 && stationPressureMb <= 1100
              ? mbToInHg(stationPressureMb + this.seaLevelPressureOffsetMb)
              : 0;
          const tempC = typeof ob[7] === 'number' && Number.isFinite(ob[7]) ? ob[7] : 18.0;
          const humidity = clamp(Math.round(typeof ob[8] === 'number' ? ob[8] : 50), 0, 100);
          const lux = Math.max(0, Math.round(typeof ob[9] === 'number' ? ob[9] : 0));
          const uv = Math.max(0, typeof ob[10] === 'number' && Number.isFinite(ob[10]) ? ob[10] : 0);
          const solar = Math.max(0, Math.round(typeof ob[11] === 'number' ? ob[11] : 0));
          const rainMm = typeof ob[12] === 'number' && Number.isFinite(ob[12]) ? Math.max(0, ob[12]) : 0;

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
            isSeaLevelPressureCalibrated: slpCalibrated,
            airTempF: celsiusToFahrenheit(tempC),
            humidityPct: humidity,
            illuminanceLux: lux,
            uvIndex: uv,
            solarRadiationWm2: solar,
            rainIntervalIn: mmToInches(rainMm),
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
